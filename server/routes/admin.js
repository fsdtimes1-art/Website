const express  = require('express');
const router   = express.Router();
const multer   = require('multer');
const { v4: uuidv4 } = require('uuid');
const supabase = require('../lib/supabase');
const { createSession, revokeSession, extractToken, adminAuth, requireAdmin, checkLoginLockout, recordLoginFailure, clearLoginFailures } = require('../lib/auth');
const { getClientIp } = require('../lib/rateLimit');
const { generateTicketsAndSendEmails } = require('../services/ticketService');
const { generateSeparateTicketPDFsZip, generateTicketPDF, generateInvoicePDF } = require('../services/pdfService');
const { generateEventPassPDF, generateEventPassZip } = require('../services/passService');
const { sendOnSpotInvoiceEmail, sendCorrectionRequestEmail, sendTransferRejectionEmail, sendWaitlistAvailableEmail } = require('../services/emailService');
const { reserveSeatsAtomic, releaseSeatsAtomic, releasePromoCode, expireUnpaidHolds } = require('../services/inventoryService');

const uploadPassTemplate = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 10 * 1024 * 1024 },
});

// ============================================================
// AUTH — short-lived, revocable server sessions
// ============================================================
router.post('/login', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const lock = await checkLoginLockout(ip);
    if (lock.locked) {
      return res.status(429).json({ error: `Too many failed login attempts. Try again in ${lock.mins} minute(s).` });
    }

    const { key } = req.body || {};
    const session = await createSession(key);
    if (!session) {
      const failState = await recordLoginFailure(ip);
      const remaining = Math.max(0, 5 - failState.count);
      return res.status(401).json({
        error: remaining > 0
          ? `Invalid key. ${remaining} attempt(s) left before 15-min lockout.`
          : 'Too many failed login attempts. Locked for 15 minutes.',
      });
    }
    await clearLoginFailures(ip);

    const PERSISTENT_MS = 3650 * 24 * 60 * 60 * 1000;
    res.cookie('ft_admin_session', session.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure:   process.env.NODE_ENV === 'production',
      maxAge:   session.role === 'scanner' ? 60 * 60 * 1000 : (session.neverExpires ? PERSISTENT_MS : 12 * 60 * 60 * 1000),
    });

    res.json({
      sessionToken: session.token,
      role:         session.role,
      neverExpires: Boolean(session.neverExpires),
      expiresAt:    session.expiresAt,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/logout', async (req, res) => {
  const token = extractToken(req) || req.headers['x-admin-key'] || '';
  await revokeSession(token);
  res.clearCookie('ft_admin_session');
  res.json({ ok: true });
});

router.use(adminAuth);

// ============================================================
// ME — returns role and expiry so frontend knows what to show
// ============================================================
router.get('/me', (req, res) => {
  res.json({ role: req.role, expiresAt: req.sessionExpiresAt || null });
});

async function fetchAllAdminRows(buildQuery) {
  const PAGE = 1000;
  let from = 0;
  const all = [];
  while (true) {
    const { data, error } = await buildQuery().range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (rows.length < PAGE) break;
    from += PAGE;
  }
  return all;
}

// ============================================================
// DASHBOARD — admin only (supports optional ?eventId=...)
// ============================================================
router.get('/dashboard', requireAdmin, async (req, res) => {
  try {
    const { eventId } = req.query;

    const [eventsRes, allPurchases, allTickets, allPhysTickets] = await Promise.all([
      supabase.from('events').select('id, name, is_active, date'),
      fetchAllAdminRows(() => supabase.from('purchases').select('id, total_amount, status, event_id, created_at, added_by, quantity').order('id')),
      fetchAllAdminRows(() => supabase.from('tickets').select('id, purchase_id, event_id, scanned, voided').order('id')),
      fetchAllAdminRows(() => supabase.from('physical_tickets').select('id, status, scanned, event_id').order('id')),
    ]);

    const events         = eventsRes.data     || [];

    const purchases   = eventId ? allPurchases.filter(p => p.event_id === eventId)   : allPurchases;
    const tickets     = eventId ? allTickets.filter(t => t.event_id === eventId)     : allTickets;
    const physTickets = eventId ? allPhysTickets.filter(t => t.event_id === eventId) : allPhysTickets;

    const totalRevenue = purchases
      .filter(p => p.status === 'completed')
      .reduce((sum, p) => sum + Number(p.total_amount), 0);

    // Partial order void adjustment: calculate net revenue after any voided e-tickets
    const ticketsByPurchase = {};
    tickets.forEach(t => {
      if (!t.purchase_id) return;
      if (!ticketsByPurchase[t.purchase_id]) ticketsByPurchase[t.purchase_id] = [];
      ticketsByPurchase[t.purchase_id].push(t);
    });
    let voidedRevenue = 0;
    purchases.filter(p => p.status === 'completed').forEach(p => {
      const pTickets = ticketsByPurchase[p.id] || [];
      const voidedCount = pTickets.filter(t => t.voided).length;
      if (pTickets.length > 0 && voidedCount > 0) {
        voidedRevenue += Math.round((Number(p.total_amount || 0) * voidedCount) / pTickets.length);
      }
    });
    const netRevenue = Math.max(0, totalRevenue - voidedRevenue);

    // ── E-Ticket stats (exclude PR / Complimentary passes from paid sales) ──
    const prPurchaseIds = new Set(purchases.filter(p => p.added_by === 'pr_comp').map(p => p.id));
    const prTicketsCount = purchases
      .filter(p => p.added_by === 'pr_comp')
      .reduce((sum, p) => sum + Number(p.quantity || 1), 0);

    const paidTickets     = tickets.filter(t => !prPurchaseIds.has(t.purchase_id));
    const totalETickets   = paidTickets.length;
    const scannedETickets = paidTickets.filter(t => t.scanned).length;
    const voidedETickets  = paidTickets.filter(t => t.voided).length;
    const remainingETickets = Math.max(0, totalETickets - scannedETickets - voidedETickets);
    const activeEvents    = events.filter(e => e.is_active).length;

    // ── Physical ticket stats ───────────────────────────────
    const totalPhysical     = physTickets.length;
    const activePhysical    = physTickets.filter(t => t.status === 'active').length;
    const scannedPhysical   = physTickets.filter(t => t.scanned).length;
    const voidPhysical      = physTickets.filter(t => t.status === 'void').length;
    const remainingPhysical = Math.max(0, activePhysical - scannedPhysical);

    // ── Event Pass stats (Vendor, Management, Media, Crew) ──
    const passRows = purchases.filter(p => p.status === 'event_pass');
    const passesByType = {};
    let totalPasses = 0;
    passRows.forEach(p => {
      const type = p.added_by || 'Event Pass';
      const qty  = Number(p.quantity || 1);
      passesByType[type] = (passesByType[type] || 0) + qty;
      totalPasses += qty;
    });

    // ── On-Spot Billing stats ───────────────────────────────
    const onspotPhysicalRows = purchases.filter(p => p.added_by === 'onspot_physical');
    const onspotEticketRows  = purchases.filter(p => p.added_by === 'onspot_eticket');
    const onSpot = {
      physicalCount:       onspotPhysicalRows.length,
      physicalTicketsSold: onspotPhysicalRows.reduce((s, p) => s + Number(p.quantity || 1), 0),
      eticketCount:        onspotEticketRows.length,
      revenue:             [...onspotPhysicalRows, ...onspotEticketRows].reduce((s, p) => s + Number(p.total_amount || 0), 0),
    };

    const revenueByEvent = {};
    allPurchases
      .filter(p => p.status === 'completed')
      .forEach(p => {
        revenueByEvent[p.event_id] = (revenueByEvent[p.event_id] || 0) + Number(p.total_amount);
      });

    const eventStats = events.map(e => ({
      ...e,
      revenue:      revenueByEvent[e.id] || 0,
      tickets_sold: allTickets.filter(t => t.event_id === e.id).length,
    }));

    res.json({
      totalRevenue,
      netRevenue,
      voidedRevenue,
      // E-Ticket section
      totalTickets:     totalETickets,
      scannedTickets:   scannedETickets,
      voidedTickets:    voidedETickets,
      remainingTickets: remainingETickets,
      prTickets:        prTicketsCount,
      // Physical ticket section
      physicalTickets: {
        total:     totalPhysical,
        active:    activePhysical,
        scanned:   scannedPhysical,
        voided:    voidPhysical,
        inactive:  totalPhysical - activePhysical - voidPhysical,
        remaining: remainingPhysical,
      },
      // Event Passes
      eventPasses: {
        total:  totalPasses,
        byType: passesByType,
      },
      // On-Spot Billing
      onSpot,
      // Events
      activeEvents,
      totalEvents: events.length,
      eventsList:  events,
      eventStats,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// EVENTS — accessible to admin and scanner (for Scan & On-Spot Billing)
// ============================================================
router.get('/events', async (req, res) => {
  try {
    const [eventsRes, purchasesRes] = await Promise.all([
      supabase
        .from('events')
        .select('*, seat_categories(*)')
        .order('date', { ascending: false }),
      supabase
        .from('purchases')
        .select('event_id, total_amount, status')
        .eq('status', 'completed'),
    ]);

    if (eventsRes.error) throw eventsRes.error;
    if (purchasesRes.error) throw purchasesRes.error;

    const revenueByEvent = {};
    (purchasesRes.data || []).forEach(p => {
      revenueByEvent[p.event_id] = (revenueByEvent[p.event_id] || 0) + Number(p.total_amount);
    });

    const events = (eventsRes.data || []).map(e => ({
      ...e,
      revenue: revenueByEvent[e.id] || 0,
    }));

    res.json(events);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function normalizeDirectTransferFields(body = {}) {
  const method = String(body.direct_transfer_method || '').trim();
  const title  = String(body.direct_transfer_account_title || '').trim();
  const number = String(body.direct_transfer_account_number || '').trim();
  const instructions = String(body.direct_transfer_instructions || '').trim();
  const requested = Boolean(body.direct_transfer_enabled);
  const configured = Boolean(method && title && number);
  const rawMins = Number(body.direct_transfer_hold_minutes);
  const holdMins = Number.isFinite(rawMins) ? Math.min(180, Math.max(5, Math.round(rawMins))) : 30;
  const rawMaxOrder = Number(body.max_tickets_per_order);
  const maxOrder = Number.isFinite(rawMaxOrder) ? Math.min(50, Math.max(1, Math.round(rawMaxOrder))) : 10;
  return {
    whatsapp_enabled:               body.whatsapp_enabled !== false,
    direct_transfer_enabled:        requested && configured,
    direct_transfer_method:         method || null,
    direct_transfer_account_title:  title || null,
    direct_transfer_account_number: number || null,
    direct_transfer_instructions:   instructions || null,
    direct_transfer_hold_minutes:   holdMins,
    max_tickets_per_order:          maxOrder,
    sales_close_at:                 body.sales_close_at ? new Date(body.sales_close_at).toISOString() : null,
  };
}

function detectArtworkType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return { mime: 'image/png', ext: 'png' };
  if (buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

const uploadArtwork = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 5 * 1024 * 1024 },
});

// POST /admin/events/artwork — upload event banner to public Supabase Storage (5 MB max)
router.post('/events/artwork', requireAdmin, (req, res, next) => {
  uploadArtwork.single('artwork')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Artwork must be 5 MB or smaller' });
      return res.status(400).json({ error: err.message });
    }
    next();
  });
}, async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'Artwork file is required' });
    }
    const imgType = detectArtworkType(req.file.buffer);
    if (!imgType) {
      return res.status(400).json({ error: 'Invalid image. Only JPG, PNG, or WebP files are allowed.' });
    }

    const filePath = `banners/event-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${imgType.ext}`;
    const { error: upErr } = await supabase.storage
      .from('event-artwork')
      .upload(filePath, req.file.buffer, { contentType: imgType.mime, upsert: true });

    if (upErr) throw upErr;
    const { data: pub } = supabase.storage.from('event-artwork').getPublicUrl(filePath);
    res.json({ url: pub.publicUrl });
  } catch (err) {
    console.error('Artwork upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/events', requireAdmin, async (req, res) => {
  try {
    const { name, description, image_url, date, end_time, venue, is_featured, categories, discounts } = req.body;

    if (!name || !date || !venue) {
      return res.status(400).json({ error: 'name, date and venue are required' });
    }

    const dtFields = normalizeDirectTransferFields(req.body);
    if (req.body.direct_transfer_enabled && !dtFields.direct_transfer_enabled) {
      return res.status(400).json({ error: 'To enable Direct Transfer, provide receiving method, account title, and account number/IBAN.' });
    }

    const { data: event, error: eventError } = await supabase
      .from('events')
      .insert({
        name,
        description,
        image_url,
        date,
        end_time: end_time || null,
        venue,
        is_active:   req.body.is_active ?? true,
        is_featured: is_featured || false,
        discounts: discounts || [],
        ...dtFields,
      })
      .select()
      .single();

    if (eventError) throw eventError;

    if (categories && categories.length > 0) {
      const rows = categories.map((c, idx) => ({
        event_id:    event.id,
        name:        c.name,
        price:       c.price,
        service_fee: c.service_fee ?? 220,
        total_seats: c.total_seats,
        sort_order:  c.sort_order ?? idx,
      }));

      const { error: catError } = await supabase
        .from('seat_categories')
        .insert(rows);

      if (catError) throw catError;
    }

    // Optional draft promo codes passed during event creation
    if (Array.isArray(req.body.promos) && req.body.promos.length > 0) {
      const promoRows = req.body.promos
        .filter(p => p && p.code && Number(p.discountValue) > 0)
        .map(p => ({
          event_id:       event.id,
          code:           String(p.code).trim().toUpperCase().replace(/\s+/g, ''),
          discount_type:  p.discountType === 'flat' ? 'flat' : 'percent',
          discount_value: Number(p.discountValue),
          max_uses:       p.maxUses ? Number(p.maxUses) : null,
          used_count:     0,
          expires_at:     p.expiresAt ? new Date(p.expiresAt).toISOString() : null,
          is_active:      true,
        }));
      if (promoRows.length > 0) {
        const { error: pErr } = await supabase.from('promo_codes').insert(promoRows);
        if (pErr) console.warn('Draft promo insert warning:', pErr.message);
      }
    }

    const { data: full } = await supabase
      .from('events')
      .select('*, seat_categories(*)')
      .eq('id', event.id)
      .single();

    res.status(201).json(full);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/events/:id', requireAdmin, async (req, res) => {
  try {
    const { name, description, image_url, date, end_time, venue, is_active, is_featured, categories, discounts } = req.body;

    const dtFields = normalizeDirectTransferFields(req.body);
    if (req.body.direct_transfer_enabled && !dtFields.direct_transfer_enabled) {
      return res.status(400).json({ error: 'To enable Direct Transfer, provide receiving method, account title, and account number/IBAN.' });
    }

    const { error: eventError } = await supabase
      .from('events')
      .update({
        name,
        description,
        image_url,
        date,
        end_time: end_time || null,
        venue,
        is_active,
        is_featured: is_featured ?? false,
        discounts: discounts || [],
        ...dtFields,
      })
      .eq('id', req.params.id);

    if (eventError) throw eventError;

    if (categories && categories.length > 0) {
      for (let idx = 0; idx < categories.length; idx++) {
        const cat = categories[idx];
        const sortOrder = cat.sort_order ?? idx;
        if (cat.id) {
          const { data: existingCat } = await supabase
            .from('seat_categories')
            .select('sold_seats')
            .eq('id', cat.id)
            .single();
          if (existingCat && Number(cat.total_seats) < Number(existingCat.sold_seats || 0)) {
            return res.status(400).json({
              error: `Total seats for "${cat.name}" cannot be less than already sold seats (${existingCat.sold_seats}).`,
            });
          }
          await supabase
            .from('seat_categories')
            .update({ name: cat.name, price: cat.price, service_fee: cat.service_fee ?? 220, total_seats: cat.total_seats, sort_order: sortOrder })
            .eq('id', cat.id);
        } else {
          await supabase
            .from('seat_categories')
            .insert({ event_id: req.params.id, name: cat.name, price: cat.price, service_fee: cat.service_fee ?? 220, total_seats: cat.total_seats, sort_order: sortOrder });
        }
      }
    }

    const { data: full } = await supabase
      .from('events')
      .select('*, seat_categories(*)')
      .eq('id', req.params.id)
      .single();

    res.json(full);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/events/:id/toggle', requireAdmin, async (req, res) => {
  try {
    const { data: event } = await supabase
      .from('events')
      .select('is_active')
      .eq('id', req.params.id)
      .single();

    const { data, error } = await supabase
      .from('events')
      .update({ is_active: !event.is_active })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/events/:id', requireAdmin, async (req, res) => {
  try {
    const { confirmationName } = req.body || {};
    const { data: event, error: eventError } = await supabase
      .from('events')
      .select('id, name, date, is_active')
      .eq('id', req.params.id)
      .single();

    if (eventError || !event) return res.status(404).json({ error: 'Event not found' });
    if (confirmationName !== event.name) {
      return res.status(400).json({ error: 'Type the exact event name to confirm permanent deletion' });
    }

    if (event.is_active || new Date(event.date) >= new Date()) {
      return res.status(400).json({ error: 'Only hidden past events can be permanently deleted' });
    }

    const { data, error } = await supabase
      .rpc('admin_delete_past_event', { p_event_id: req.params.id });

    if (error) throw error;
    res.json({ success: true, cleanup: Array.isArray(data) ? data[0] : data });
  } catch (err) {
    console.error('Delete past event error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/events/:eventId/categories/:catId', requireAdmin, async (req, res) => {
  try {
    const { error } = await supabase
      .from('seat_categories')
      .delete()
      .eq('id', req.params.catId)
      .eq('event_id', req.params.eventId);

    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/events/:id/duplicate — clone an event with all categories (no sold_seats)
router.post('/events/:id/duplicate', requireAdmin, async (req, res) => {
  try {
    const { data: src, error: srcErr } = await supabase
      .from('events')
      .select('*, seat_categories(*)')
      .eq('id', req.params.id)
      .single();

    if (srcErr || !src) return res.status(404).json({ error: 'Event not found' });

    // New date = 7 days from now
    const newDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const { data: newEvent, error: insertErr } = await supabase
      .from('events')
      .insert({
        name:        `Copy of ${src.name}`,
        description: src.description,
        image_url:   src.image_url,
        date:        newDate,
        end_time:    null,
        venue:       src.venue,
        is_active:   false,
        is_featured: false,
        discounts:   src.discounts || [],
      })
      .select()
      .single();

    if (insertErr) throw insertErr;

    if (src.seat_categories?.length > 0) {
      const catRows = src.seat_categories.map(c => ({
        event_id:    newEvent.id,
        name:        c.name,
        price:       c.price,
        service_fee: c.service_fee ?? 220,
        total_seats: c.total_seats,
        sold_seats:  0,
      }));
      await supabase.from('seat_categories').insert(catRows);
    }

    const { data: full } = await supabase
      .from('events')
      .select('*, seat_categories(*)')
      .eq('id', newEvent.id)
      .single();

    res.status(201).json(full);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// ============================================================
// PURCHASES — admin only
// ============================================================
router.get('/purchases', requireAdmin, async (req, res) => {
  try {
    await expireUnpaidHolds();
    const { eventId } = req.query;

    let query = supabase
      .from('purchases')
      .select(`
        *,
        events (name, date, venue),
        tickets (id, seat_number, scanned, voided, seat_categories(name, price))
      `)
      .neq('status', 'event_pass')
      .or('added_by.is.null,added_by.neq.onspot_physical')
      .order('created_at', { ascending: false });

    if (eventId) query = query.eq('event_id', eventId);

    const { data, error } = await query;
    if (error) throw error;

    const rows = data || [];
    const txRefCounts = {};
    rows.forEach(p => {
      const norm = String(p.transaction_ref || '').trim().toLowerCase();
      if (norm) txRefCounts[norm] = (txRefCounts[norm] || 0) + 1;
    });

    const nowMs = Date.now();
    const enriched = rows.map(p => {
      const norm = String(p.transaction_ref || '').trim().toLowerCase();
      const duplicate_tx_ref_warning = Boolean(norm && txRefCounts[norm] > 1);
      const is_overdue =
        (p.status === 'under_review' && p.proof_submitted_at && (nowMs - new Date(p.proof_submitted_at).getTime()) > 60 * 60 * 1000) ||
        (p.status === 'awaiting_transfer' && p.hold_expires_at && new Date(p.hold_expires_at).getTime() < nowMs);
      const tList = p.tickets || [];
      const voidedTicketCount = tList.filter(t => t.voided).length;
      const activeTicketCount = tList.length > 0 ? (tList.length - voidedTicketCount) : Number(p.quantity || 1);
      const netAmount = tList.length > 0 && voidedTicketCount > 0
        ? Math.round((Number(p.total_amount || 0) * activeTicketCount) / tList.length)
        : Number(p.total_amount || 0);
      return {
        ...p,
        duplicate_tx_ref_warning,
        is_overdue,
        activeTicketCount,
        voidedTicketCount,
        netAmount,
      };
    });

    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/purchases/manual — comp/manual ticket, no payment
router.post('/purchases/manual', requireAdmin, async (req, res) => {
  try {
    const {
      eventId,
      categoryId,
      quantity,
      buyerName,
      buyerEmail,
      buyerPhone,
      sendEmail = true,
      isPr = false,
    } = req.body;

    const shouldEmail = sendEmail !== false;
    const isPrTicket  = Boolean(isPr);

    if (!eventId || !categoryId || !quantity || !buyerName || (shouldEmail && !buyerEmail)) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const effectiveEmail = (buyerEmail || '').trim() || 'pr@faisalabadtimes.co';

    const { data: category, error: catError } = await supabase
      .from('seat_categories')
      .select('*, events(*)')
      .eq('id', categoryId)
      .single();

    if (catError || !category) {
      return res.status(404).json({ error: 'Category not found' });
    }

    const qty = Number(quantity);
    const reservation = await reserveSeatsAtomic(categoryId, qty);
    if (!reservation.ok) {
      return res.status(400).json({ error: reservation.error });
    }

    // Create a completed purchase record (no payment — comp ticket)
    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .insert({
        buyer_name:   buyerName,
        buyer_email:  effectiveEmail,
        buyer_phone:  buyerPhone || '',
        event_id:     eventId,
        category_id:  categoryId,
        quantity:     qty,
        total_amount: 0,
        status:       'completed',
        added_by:     isPrTicket ? 'pr_comp' : req.adminAccount,
      })
      .select()
      .single();

    if (purchaseError) {
      await releaseSeatsAtomic(categoryId, qty);
      throw purchaseError;
    }

    // Generate tickets, optionally build PDF & send confirmation email
    const tickets = await generateTicketsAndSendEmails({
      purchaseId:  purchase.id,
      eventId,
      categoryId,
      quantity:    qty,
      buyerName,
      buyerEmail:  effectiveEmail,
      buyerPhone:  buyerPhone || '',
      totalAmount: 0,
      sendEmail:   shouldEmail,
      isPr:        isPrTicket,
    });

    res.status(201).json({ ...purchase, tickets });
  } catch (err) {
    console.error('Manual sale error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/purchases/:id/separate-pdfs — download ZIP of individual 1-ticket PDFs
router.get('/purchases/:id/separate-pdfs', requireAdmin, async (req, res) => {
  try {
    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .select('*, events(*)')
      .eq('id', req.params.id)
      .single();

    if (purchaseError || !purchase) {
      return res.status(404).json({ error: 'Purchase not found' });
    }

    const { data: tickets, error: ticketsError } = await supabase
      .from('tickets')
      .select('*, seat_categories(*)')
      .eq('purchase_id', purchase.id)
      .order('seat_number', { ascending: true });

    if (ticketsError) throw ticketsError;
    if (!tickets || tickets.length === 0) {
      return res.status(400).json({ error: 'No tickets found for this purchase' });
    }

    const event    = purchase.events;
    const category = tickets[0].seat_categories || { name: 'General', price: 0 };
    const zipBuffer = await generateSeparateTicketPDFsZip(tickets, event, category, {
      isPr: purchase.added_by === 'pr_comp',
    });

    const ref = purchase.id.slice(-8);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="tickets-${ref}.zip"`);
    res.send(zipBuffer);
  } catch (err) {
    console.error('Separate PDFs error:', err);
    res.status(500).json({ error: err.message });
  }
});


// PATCH /admin/purchases/:id/verify-whatsapp
// Confirms a WhatsApp-based manual payment, mints tickets, sends emails.
router.patch('/purchases/:id/verify-whatsapp', requireAdmin, async (req, res) => {
  try {
    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .select('*')
      .eq('id', req.params.id)
      .single();

    if (purchaseError || !purchase) {
      return res.status(404).json({ error: 'Purchase not found' });
    }

    if (purchase.status !== 'whatsapp_pending') {
      return res.status(400).json({ error: 'Purchase is not pending WhatsApp verification' });
    }

    const reservation = await reserveSeatsAtomic(purchase.category_id, purchase.quantity || 1);
    if (!reservation.ok) {
      return res.status(400).json({ error: `${reservation.error} — cannot verify this order` });
    }

    const { data: lockedRows, error: updateError } = await supabase
      .from('purchases')
      .update({
        status:      'completed',
        reviewed_by: req.adminAccount,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', purchase.id)
      .eq('status', 'whatsapp_pending')
      .select();

    if (updateError) {
      await releaseSeatsAtomic(purchase.category_id, purchase.quantity || 1);
      throw updateError;
    }
    if (!lockedRows || lockedRows.length === 0) {
      await releaseSeatsAtomic(purchase.category_id, purchase.quantity || 1);
      return res.status(409).json({ error: 'Order was already verified by another request' });
    }

    const tickets = await generateTicketsAndSendEmails({
      purchaseId:  purchase.id,
      eventId:     purchase.event_id,
      categoryId:  purchase.category_id,
      quantity:    purchase.quantity,
      buyerName:   purchase.buyer_name,
      buyerEmail:  purchase.buyer_email,
      buyerPhone:  purchase.buyer_phone || '',
      totalAmount: purchase.total_amount,
      ticketNames: purchase.ticket_names || [],
      isPr:        purchase.added_by === 'pr_comp',
    });

    res.json({ ...purchase, status: 'completed', tickets });
  } catch (err) {
    console.error('Verify WhatsApp order error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// DIRECT TRANSFER PAYMENT REVIEW — admin only
// ============================================================

// GET /admin/purchases/:id/proof — stream private payment screenshot (admin-only)
router.get('/purchases/:id/proof', requireAdmin, async (req, res) => {
  try {
    const { data: purchase, error } = await supabase
      .from('purchases')
      .select('id, proof_storage_path, proof_mime_type')
      .eq('id', req.params.id)
      .single();

    if (error || !purchase) {
      return res.status(404).json({ error: 'Purchase not found' });
    }
    if (!purchase.proof_storage_path) {
      return res.status(404).json({ error: 'No payment screenshot uploaded for this order' });
    }

    const { data: fileBlob, error: dlErr } = await supabase.storage
      .from('payment-proofs')
      .download(purchase.proof_storage_path);

    if (dlErr || !fileBlob) {
      return res.status(404).json({ error: 'Proof image not found in private storage' });
    }

    const buf = Buffer.from(await fileBlob.arrayBuffer());
    res.setHeader('Content-Type', purchase.proof_mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buf);
  } catch (err) {
    console.error('Fetch proof error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/purchases/:id/review — approve, request_correction, or reject
router.post('/purchases/:id/review', requireAdmin, async (req, res) => {
  try {
    const { action, reason = '' } = req.body || {};
    if (!['approve', 'request_correction', 'reject'].includes(action)) {
      return res.status(400).json({ error: 'Invalid review action' });
    }

    const trimmedReason = String(reason || '').trim();
    if ((action === 'request_correction' || action === 'reject') && !trimmedReason) {
      return res.status(400).json({ error: 'A reason is required when requesting correction or rejecting' });
    }

    const { data: purchase, error: pErr } = await supabase
      .from('purchases')
      .select('*')
      .eq('id', req.params.id)
      .single();

    if (pErr || !purchase) {
      return res.status(404).json({ error: 'Purchase not found' });
    }

    if (purchase.status === 'completed') {
      return res.status(409).json({ error: 'This purchase has already been approved and issued' });
    }
    if (purchase.status === 'rejected') {
      return res.status(409).json({ error: 'This purchase was already rejected' });
    }

    const now = new Date().toISOString();

    if (action === 'request_correction') {
      if (!['under_review', 'correction_requested', 'awaiting_transfer'].includes(purchase.status)) {
        return res.status(400).json({ error: `Cannot request correction from status "${purchase.status}"` });
      }
      const { data: updated, error: updErr } = await supabase
        .from('purchases')
        .update({
          status:        'correction_requested',
          review_reason: trimmedReason,
          reviewed_by:   req.adminAccount,
          reviewed_at:   now,
        })
        .eq('id', purchase.id)
        .eq('status', purchase.status)
        .select()
        .single();

      if (updErr) throw updErr;

      // Send professional correction email with private return link
      try {
        const { data: ev } = await supabase.from('events').select('name').eq('id', purchase.event_id).maybeSingle();
        const clientBase = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
        const evSlug = String(ev?.name || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || purchase.event_id;
        const returnUrl = purchase.access_token
          ? `${clientBase}/events/${evSlug}?order=${purchase.id}&token=${purchase.access_token}`
          : '';
        await sendCorrectionRequestEmail({
          buyerEmail:    purchase.buyer_email,
          buyerName:     purchase.buyer_name,
          eventName:     ev?.name || 'Faisalabad Times Event',
          transferRef:   purchase.transfer_ref || purchase.id.slice(-8).toUpperCase(),
          reason:        trimmedReason,
          returnUrl,
          totalAmount:   purchase.total_amount,
          holdExpiresAt: purchase.hold_expires_at || null,
        });
      } catch (mailErr) {
        console.warn('Correction email warning:', mailErr.message);
      }

      return res.json(updated);
    }

    if (action === 'reject') {
      const holdsSeats = ['awaiting_transfer', 'under_review', 'correction_requested'].includes(purchase.status);
      const { data: updated, error: updErr } = await supabase
        .from('purchases')
        .update({
          status:        'rejected',
          review_reason: trimmedReason,
          reviewed_by:   req.adminAccount,
          reviewed_at:   now,
        })
        .eq('id', purchase.id)
        .eq('status', purchase.status)
        .select();

      if (updErr) throw updErr;
      if (!updated || updated.length === 0) {
        return res.status(409).json({ error: 'Order status changed concurrently' });
      }
      if (holdsSeats && purchase.category_id) {
        await releaseSeatsAtomic(purchase.category_id, purchase.quantity || 1);
      }
      if (purchase.promo_code) {
        await releasePromoCode(purchase.event_id, purchase.promo_code);
      }

      try {
        const { data: ev } = await supabase.from('events').select('name').eq('id', purchase.event_id).maybeSingle();
        await sendTransferRejectionEmail({
          buyerEmail:    purchase.buyer_email,
          buyerName:     purchase.buyer_name,
          eventName:     ev?.name || 'Faisalabad Times Event',
          transferRef:   purchase.transfer_ref || purchase.id.slice(-8).toUpperCase(),
          reason:        trimmedReason,
          bookingStatus: 'Not Verified (Seats Released)',
        });
      } catch (mailErr) {
        console.warn('Rejection email warning:', mailErr.message);
      }

      return res.json(updated[0]);
    }

    // action === 'approve'
    const txRef = String(purchase.transaction_ref || '').trim();
    if (!txRef) {
      return res.status(400).json({ error: 'Cannot approve without a submitted transaction reference' });
    }
    if (!purchase.proof_storage_path) {
      return res.status(400).json({ error: 'Cannot approve without a payment screenshot' });
    }

    // Check duplicate completed transaction_ref
    const { data: completedAll } = await supabase
      .from('purchases')
      .select('id, transaction_ref')
      .eq('status', 'completed');

    const dup = (completedAll || []).find(
      row => row.id !== purchase.id &&
      row.transaction_ref &&
      row.transaction_ref.trim().toLowerCase() === txRef.toLowerCase()
    );
    if (dup) {
      return res.status(409).json({ error: `Duplicate transaction reference "${txRef}" was already approved on order ${dup.id.slice(-8)}` });
    }

    // If hold was expired, re-reserve seats atomically first
    let reReserved = false;
    if (purchase.status === 'expired') {
      const resv = await reserveSeatsAtomic(purchase.category_id, purchase.quantity || 1);
      if (!resv.ok) {
        return res.status(409).json({ error: `Cannot approve late transfer: ${resv.error}` });
      }
      reReserved = true;
    }

    // Atomic status transition: only one concurrent approval can win
    const { data: locked, error: lockErr } = await supabase
      .from('purchases')
      .update({
        status:        'completed',
        review_reason: trimmedReason || null,
        reviewed_by:   req.adminAccount,
        reviewed_at:   now,
      })
      .eq('id', purchase.id)
      .eq('status', purchase.status)
      .select();

    if (lockErr) {
      if (reReserved) await releaseSeatsAtomic(purchase.category_id, purchase.quantity || 1);
      if (String(lockErr.message || '').toLowerCase().includes('unique') || String(lockErr.message || '').toLowerCase().includes('duplicate')) {
        return res.status(409).json({ error: `Duplicate transaction reference "${txRef}" is already used on a completed order` });
      }
      throw lockErr;
    }

    if (!locked || locked.length === 0) {
      if (reReserved) await releaseSeatsAtomic(purchase.category_id, purchase.quantity || 1);
      return res.status(409).json({ error: 'Order was already processed concurrently' });
    }

    const tickets = await generateTicketsAndSendEmails({
      purchaseId:  purchase.id,
      eventId:     purchase.event_id,
      categoryId:  purchase.category_id,
      quantity:    purchase.quantity || 1,
      buyerName:   purchase.buyer_name,
      buyerEmail:  purchase.buyer_email,
      buyerPhone:  purchase.buyer_phone || '',
      totalAmount: purchase.total_amount,
      ticketNames: purchase.ticket_names || [],
      isPr:        purchase.added_by === 'pr_comp',
    });

    const { data: finalPurchase } = await supabase
      .from('purchases')
      .select('*')
      .eq('id', purchase.id)
      .single();

    res.json({ ...(finalPurchase || locked[0]), tickets });
  } catch (err) {
    console.error('Review direct transfer error:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /admin/purchases/:id
// Permanently deletes a purchase and its associated tickets.
// Works for ALL statuses (whatsapp_pending, completed, etc.).
// Revenue totals and ticket counts drop automatically since dashboard queries are live.
// Guard: blocks deletion if ANY ticket in the order has already been scanned at the gate.
router.delete('/purchases/:id', requireAdmin, async (req, res) => {
  try {
    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .select('id, status, buyer_name, total_amount, category_id, quantity, added_by')
      .eq('id', req.params.id)
      .single();

    if (purchaseError || !purchase) {
      return res.status(404).json({ error: 'Purchase not found' });
    }

    // Block if any ticket has been scanned (entry already granted — can't un-admit someone)
    const { data: scannedTickets, error: scanErr } = await supabase
      .from('tickets')
      .select('id, seat_number, scanned')
      .eq('purchase_id', purchase.id)
      .eq('scanned', true)
      .limit(1);

    if (scanErr) throw scanErr;

    if (scannedTickets && scannedTickets.length > 0) {
      return res.status(400).json({
        error: `Cannot delete — ticket ${scannedTickets[0].seat_number} has already been scanned at the gate. The holder has been admitted.`
      });
    }

    // Delete tickets first (cascade safety), then purchase
    const { error: ticketDeleteErr } = await supabase
      .from('tickets')
      .delete()
      .eq('purchase_id', purchase.id);

    if (ticketDeleteErr) throw ticketDeleteErr;

    const { error: deleteErr } = await supabase
      .from('purchases')
      .delete()
      .eq('id', purchase.id);

    if (deleteErr) throw deleteErr;

    if (['awaiting_transfer', 'under_review', 'correction_requested', 'completed'].includes(purchase.status) && purchase.category_id && purchase.added_by !== 'onspot_physical') {
      await releaseSeatsAtomic(purchase.category_id, purchase.quantity || 1);
    }

    console.log(`🗑️ Purchase ${purchase.id} (${purchase.buyer_name}, ${purchase.status}, PKR ${purchase.total_amount}) deleted by ${req.adminAccount}`);
    res.json({ success: true, id: purchase.id });
  } catch (err) {
    console.error('Delete purchase error:', err);
    res.status(500).json({ error: err.message });
  }
});


// ============================================================

// POST /admin/purchases/:id/resend-email — re-send ticket confirmation email to buyer
router.post('/purchases/:id/resend-email', requireAdmin, async (req, res) => {
  try {
    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .select('*')
      .eq('id', req.params.id)
      .single();

    if (purchaseError || !purchase) {
      return res.status(404).json({ error: 'Purchase not found' });
    }

    if (purchase.status !== 'completed') {
      return res.status(400).json({ error: 'Can only resend emails for completed purchases' });
    }

    await generateTicketsAndSendEmails({
      purchaseId:  purchase.id,
      eventId:     purchase.event_id,
      categoryId:  purchase.category_id,
      quantity:    purchase.quantity,
      buyerName:   purchase.buyer_name,
      buyerEmail:  purchase.buyer_email,
      buyerPhone:  purchase.buyer_phone || '',
      totalAmount: purchase.total_amount,
      ticketNames: purchase.ticket_names || [],
      isPr:        purchase.added_by === 'pr_comp',
    });

    const { data: refreshed } = await supabase
      .from('purchases')
      .select('email_status, email_error')
      .eq('id', purchase.id)
      .single();

    if (refreshed?.email_status === 'failed') {
      return res.status(502).json({ error: refreshed.email_error || 'Email delivery failed' });
    }

    res.json({ success: true, message: `Tickets resent to ${purchase.buyer_email}` });
  } catch (err) {
    console.error('Resend email error:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /admin/tickets/:ticketId/attendee — edit attendee name on an issued unscanned ticket
router.patch('/tickets/:ticketId/attendee', requireAdmin, async (req, res) => {
  try {
    const newName = String(req.body?.buyerName || '').trim();
    if (!newName) {
      return res.status(400).json({ error: 'Attendee name is required' });
    }

    const { data: ticket, error: fetchErr } = await supabase
      .from('tickets')
      .select('id, scanned, voided')
      .eq('id', req.params.ticketId)
      .single();

    if (fetchErr || !ticket) return res.status(404).json({ error: 'Ticket not found' });
    if (ticket.scanned) return res.status(400).json({ error: 'Cannot edit attendee name after ticket is scanned' });
    if (ticket.voided) return res.status(400).json({ error: 'Cannot edit a voided ticket' });

    const { data: updated, error: updErr } = await supabase
      .from('tickets')
      .update({ buyer_name: newName })
      .eq('id', ticket.id)
      .select()
      .single();

    if (updErr) throw updErr;
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// PROMO CODES & WAITLIST — admin only
// ============================================================

router.get('/events/:id/promos', requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('promo_codes')
      .select('*')
      .eq('event_id', req.params.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/events/:id/promos', requireAdmin, async (req, res) => {
  try {
    const code = String(req.body?.code || '').trim().toUpperCase().replace(/\s+/g, '');
    const discountType = req.body?.discountType === 'flat' ? 'flat' : 'percent';
    const discountValue = Number(req.body?.discountValue);
    const maxUses = req.body?.maxUses ? Number(req.body.maxUses) : null;
    const expiresAt = req.body?.expiresAt ? new Date(req.body.expiresAt).toISOString() : null;

    if (!code || !Number.isFinite(discountValue) || discountValue <= 0) {
      return res.status(400).json({ error: 'Promo code and positive discount value are required' });
    }
    if (discountType === 'percent' && discountValue > 100) {
      return res.status(400).json({ error: 'Percentage discount cannot exceed 100%' });
    }

    const { data, error } = await supabase
      .from('promo_codes')
      .insert({
        event_id:       req.params.id,
        code,
        discount_type:  discountType,
        discount_value: discountValue,
        max_uses:       maxUses,
        used_count:     0,
        expires_at:     expiresAt,
        is_active:      true,
      })
      .select()
      .single();

    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/promos/:promoId/toggle', requireAdmin, async (req, res) => {
  try {
    const { data: existing, error: fErr } = await supabase
      .from('promo_codes')
      .select('is_active')
      .eq('id', req.params.promoId)
      .single();
    if (fErr || !existing) return res.status(404).json({ error: 'Promo not found' });

    const { data, error } = await supabase
      .from('promo_codes')
      .update({ is_active: !existing.is_active })
      .eq('id', req.params.promoId)
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/promos/:promoId', requireAdmin, async (req, res) => {
  try {
    const { error } = await supabase.from('promo_codes').delete().eq('id', req.params.promoId);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/events/:id/waitlist', requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('event_waitlist')
      .select('*, seat_categories(name)')
      .eq('event_id', req.params.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/events/:id/waitlist/notify — email all un-notified waitlist entries
router.post('/events/:id/waitlist/notify', requireAdmin, async (req, res) => {
  try {
    const { data: ev } = await supabase
      .from('events')
      .select('id, name')
      .eq('id', req.params.id)
      .single();

    if (!ev) return res.status(404).json({ error: 'Event not found' });

    const { data: waiting, error } = await supabase
      .from('event_waitlist')
      .select('*, seat_categories(name)')
      .eq('event_id', req.params.id)
      .eq('notified', false);

    if (error) throw error;
    if (!waiting || waiting.length === 0) {
      return res.json({ notified: 0, message: 'No pending waitlist entries to notify.' });
    }

    const clientBase = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
    const bookUrl = `${clientBase}/events/${ev.id}/whatsapp`;
    let sentCount = 0;

    for (const w of waiting) {
      try {
        await sendWaitlistAvailableEmail({
          email:        w.email,
          name:         w.name,
          eventName:    ev.name,
          categoryName: w.seat_categories?.name || 'Tickets',
          bookUrl,
        });
        await supabase.from('event_waitlist').update({ notified: true }).eq('id', w.id);
        sentCount++;
      } catch (mailErr) {
        console.warn(`Waitlist notify failed for ${w.email}:`, mailErr.message);
      }
    }

    res.json({ notified: sentCount, totalPending: waiting.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// VOID E-TICKET — admin only
// PATCH /admin/tickets/:id/void
// Voids a specific e-ticket (e.g. after customer refund).
// Only tickets that have NOT been scanned at the gate can be voided.
// Body: { releaseSeat?: boolean } — when true, decrements sold_seats so the seat can be resold.
// ============================================================
router.patch('/tickets/:id/void', requireAdmin, async (req, res) => {
  try {
    const releaseSeat = Boolean(req.body?.releaseSeat);
    const { data: ticket, error: fetchErr } = await supabase
      .from('tickets')
      .select('id, voided, scanned, buyer_name, seat_number, purchase_id, seat_category_id')
      .eq('id', req.params.id)
      .single();

    if (fetchErr || !ticket) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    if (ticket.scanned) {
      return res.status(400).json({
        error: `Cannot void ticket ${ticket.seat_number} — it has already been scanned at the entry gate.`
      });
    }

    if (ticket.voided) {
      return res.status(400).json({ error: `Ticket ${ticket.seat_number} is already voided.` });
    }

    const { error: updateErr } = await supabase
      .from('tickets')
      .update({
        voided:        true,
        voided_at:     new Date().toISOString(),
        voided_by:     req.adminAccount || 'admin',
        seat_released: releaseSeat,
      })
      .eq('id', ticket.id);

    if (updateErr) throw updateErr;

    if (releaseSeat && ticket.seat_category_id) {
      await releaseSeatsAtomic(ticket.seat_category_id, 1);
    }

    console.log(`⚠️ Ticket ${ticket.seat_number} (${ticket.buyer_name}) voided by ${req.adminAccount}${releaseSeat ? ' (seat released)' : ''}`);
    res.json({ success: true, ticketId: ticket.id, seatNumber: ticket.seat_number, seatReleased: releaseSeat });
  } catch (err) {
    console.error('Void ticket error:', err);
    res.status(500).json({ error: err.message });
  }
});


// ============================================================
// PORTFOLIO — admin only
// ============================================================
router.get('/portfolio', requireAdmin, async (req, res) => {
  const { data, error } = await supabase
    .from('portfolio_items')
    .select('*')
    .order('display_order', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.post('/portfolio', requireAdmin, async (req, res) => {
  const { client_name, event_name, description, image_url, event_date, attendees, is_featured } = req.body;
  const { data: latest } = await supabase
    .from('portfolio_items')
    .select('display_order')
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data, error } = await supabase
    .from('portfolio_items')
    .insert({
      client_name, event_name, description, image_url, event_date, attendees, is_featured,
      display_order: Number(latest?.display_order || 0) + 1,
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

router.put('/portfolio/order', requireAdmin, async (req, res) => {
  const { orderedIds } = req.body || {};
  if (!Array.isArray(orderedIds)) return res.status(400).json({ error: 'orderedIds must be an array' });

  const { data, error } = await supabase
    .rpc('admin_set_portfolio_order', { p_item_ids: orderedIds });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.put('/portfolio/:id', requireAdmin, async (req, res) => {
  const { client_name, event_name, description, image_url, event_date, attendees, is_featured } = req.body;
  const { data, error } = await supabase
    .from('portfolio_items')
    .update({ client_name, event_name, description, image_url, event_date, attendees, is_featured })
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.delete('/portfolio/:id', requireAdmin, async (req, res) => {
  const { error } = await supabase
    .from('portfolio_items')
    .delete()
    .eq('id', req.params.id);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ success: true });
});

// ============================================================
// EVENT PASSES — custom pass design + QR with pass info
// ============================================================

// POST /admin/event-passes/pdf
router.post('/event-passes/pdf', requireAdmin, uploadPassTemplate.single('template'), async (req, res) => {
  try {
    let passes = [];
    try {
      passes = JSON.parse(req.body.passes || '[]');
    } catch {
      return res.status(400).json({ error: 'Invalid passes JSON payload' });
    }

    if (!Array.isArray(passes) || passes.length === 0) {
      return res.status(400).json({ error: 'At least one pass is required' });
    }

    const layout = {
      passW:           Number(req.body.passW || 90),
      passH:           Number(req.body.passH || 130),
      qrX:             Number(req.body.qrX ?? 28),
      qrY:             Number(req.body.qrY ?? 56),
      qrSize:          Number(req.body.qrSize || 36),
      showInfoOverlay: req.body.showInfoOverlay !== 'false',
      infoX:           Number(req.body.infoX ?? 8),
      infoY:           Number(req.body.infoY ?? 12),
      textColor:       req.body.textColor || '#ffffff',
    };

    const templateBuffer = req.file ? req.file.buffer : null;
    const downloadMode   = req.body.downloadMode || 'combined';
    const eventId        = req.body.eventId || null;

    // Record generated passes in purchases table (status: 'event_pass') for Dashboard tracking
    if (eventId) {
      const passRecords = passes.map(p => ({
        buyer_name:     p.holderName || 'Pass Holder',
        buyer_email:    p.passId || 'pass@faisalabadtimes.co',
        buyer_phone:    p.phone || '',
        event_id:       eventId,
        quantity:       1,
        total_amount:   0,
        status:         'event_pass',
        added_by:       p.passType || 'Event Pass',
        lemon_order_id: p.organization || '',
      }));
      const { error: passSaveErr } = await supabase.from('purchases').insert(passRecords);
      if (passSaveErr) console.warn('Pass tracking insert warning:', passSaveErr.message);
    }

    if (downloadMode === 'separate' && passes.length > 1) {
      const zipBuffer = await generateEventPassZip(passes, templateBuffer, layout);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="event-passes-${Date.now()}.zip"`);
      return res.send(zipBuffer);
    }

    const pdfBuffer = await generateEventPassPDF(passes, templateBuffer, layout);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="event-passes-${Date.now()}.pdf"`);
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Event pass PDF error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// ON-SPOT EVENT DAY BILLING — Physical or E-Ticket + Invoice
// ============================================================

// GET /admin/on-spot-billing — list all saved on-spot invoices (admin + scanner)
router.get('/on-spot-billing', async (req, res) => {
  try {
    const { eventId } = req.query;
    let query = supabase
      .from('purchases')
      .select(`
        *,
        events (name, date, venue),
        tickets (id, seat_number, scanned, seat_categories(name, price))
      `)
      .in('added_by', ['onspot_physical', 'onspot_eticket'])
      .order('created_at', { ascending: false });

    if (eventId) query = query.eq('event_id', eventId);

    const { data, error } = await query;
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    console.error('On-spot billing list error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/on-spot-billing — create on-spot sale, save invoice, optionally mint & email e-ticket + invoice (admin + scanner)
router.post('/on-spot-billing', async (req, res) => {
  try {
    const {
      eventId,
      categoryId,
      quantity = 1,
      unitPrice,
      discount = 0,
      totalAmount,
      paymentMethod = 'cash',
      deliveryType = 'physical', // 'physical' | 'eticket'
      buyerName,
      buyerEmail = '',
      buyerPhone = '',
      sendEmail = true,
    } = req.body;

    if (!eventId || !categoryId || !quantity || !buyerName) {
      return res.status(400).json({ error: 'Event, category, quantity, and customer name are required' });
    }

    if (deliveryType === 'eticket' && !buyerEmail.trim()) {
      return res.status(400).json({ error: 'Customer email is required to send an E-Ticket' });
    }

    const { data: category, error: catError } = await supabase
      .from('seat_categories')
      .select('*, events(*)')
      .eq('id', categoryId)
      .single();

    if (catError || !category) {
      return res.status(404).json({ error: 'Category not found' });
    }

    const qty = Number(quantity);
    let reservedOnSpot = false;
    if (deliveryType === 'eticket') {
      const resv = await reserveSeatsAtomic(categoryId, qty);
      if (!resv.ok) {
        return res.status(400).json({ error: resv.error });
      }
      reservedOnSpot = true;
    }

    const effectiveUnit  = unitPrice != null ? Number(unitPrice) : Number(category.price);
    const effectiveDisc  = Number(discount || 0);
    const computedTotal  = totalAmount != null ? Number(totalAmount) : Math.max(0, effectiveUnit * qty - effectiveDisc);
    const invoiceNumber  = `INV-${Date.now().toString().slice(-6)}`;
    const cleanEmail     = buyerEmail.trim();
    const storedEmail    = cleanEmail || `walkin-${invoiceNumber.toLowerCase()}@faisalabadtimes.co`;
    const addedByTag     = deliveryType === 'physical' ? 'onspot_physical' : 'onspot_eticket';

    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .insert({
        buyer_name:     buyerName.trim(),
        buyer_email:    storedEmail,
        buyer_phone:    buyerPhone.trim(),
        event_id:       eventId,
        category_id:    categoryId,
        quantity:       qty,
        total_amount:   computedTotal,
        status:         'completed',
        added_by:       addedByTag,
        lemon_order_id: `${invoiceNumber}|${paymentMethod.toUpperCase()}`,
      })
      .select()
      .single();

    if (purchaseError) {
      if (reservedOnSpot) await releaseSeatsAtomic(categoryId, qty);
      throw purchaseError;
    }

    let issuedTickets = [];
    let ticketPdfBuffer = null;

    if (deliveryType === 'eticket') {
      const { count } = await supabase
        .from('tickets')
        .select('id', { count: 'exact', head: true })
        .eq('seat_category_id', categoryId);

      const prefix  = category.name.toUpperCase().replace(/\s+/g, '').substring(0, 4);
      const nextNum = (count || 0) + 1;
      const rows    = [];

      for (let i = 0; i < qty; i++) {
        rows.push({
          purchase_id:      purchase.id,
          event_id:         eventId,
          seat_category_id: categoryId,
          seat_number:      `${prefix}-${String(nextNum + i).padStart(3, '0')}`,
          buyer_name:       buyerName.trim(),
          buyer_email:      storedEmail,
          buyer_phone:      buyerPhone.trim() || null,
          qr_code:          uuidv4(),
        });
      }

      const { data: insertedTickets, error: ticketError } = await supabase
        .from('tickets')
        .insert(rows)
        .select();

      if (ticketError) throw ticketError;
      issuedTickets = insertedTickets || [];
      ticketPdfBuffer = await generateTicketPDF(issuedTickets, category.events, category);
    }

    const invoicePdfBuffer = await generateInvoicePDF({
      invoiceNumber,
      createdAt:     purchase.created_at,
      buyerName:     buyerName.trim(),
      buyerEmail:    storedEmail,
      buyerPhone:    buyerPhone.trim(),
      eventName:     category.events?.name,
      eventVenue:    category.events?.venue,
      eventDate:     category.events?.date,
      categoryName:  category.name,
      quantity:      qty,
      unitPrice:     effectiveUnit,
      discount:      effectiveDisc,
      totalAmount:   computedTotal,
      paymentMethod,
      deliveryType,
      seatNumbers:   issuedTickets.map(t => t.seat_number),
    });

    let emailSent = false;
    if (cleanEmail && sendEmail !== false) {
      await sendOnSpotInvoiceEmail({
        buyerEmail: cleanEmail,
        buyerName:  buyerName.trim(),
        eventName:  category.events?.name || 'Event',
        categoryName: category.name,
        quantity:   qty,
        totalAmount: computedTotal,
        paymentMethod,
        deliveryType,
        invoiceNumber,
        invoicePdfBuffer,
        ticketPdfBuffer,
      });
      emailSent = true;
    }

    res.status(201).json({
      purchase,
      invoiceNumber,
      emailSent,
      tickets: issuedTickets,
    });
  } catch (err) {
    console.error('On-spot billing error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/on-spot-billing/:id/invoice-pdf — download invoice PDF for a saved on-spot sale (admin + scanner)
router.get('/on-spot-billing/:id/invoice-pdf', async (req, res) => {
  try {
    const { data: purchase, error } = await supabase
      .from('purchases')
      .select('*, events(*), tickets(seat_number, seat_categories(name, price))')
      .eq('id', req.params.id)
      .single();

    if (error || !purchase) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    let categoryName = purchase.tickets?.[0]?.seat_categories?.name || 'Ticket';
    let unitPrice    = Number(purchase.tickets?.[0]?.seat_categories?.price || 0);

    if ((!categoryName || unitPrice === 0) && purchase.category_id) {
      const { data: cat } = await supabase
        .from('seat_categories')
        .select('name, price')
        .eq('id', purchase.category_id)
        .maybeSingle();
      if (cat) {
        categoryName = cat.name;
        unitPrice = Number(cat.price);
      }
    }

    const qty = purchase.quantity || purchase.tickets?.length || 1;
    if (unitPrice === 0 && Number(purchase.total_amount) > 0) {
      unitPrice = Math.round(Number(purchase.total_amount) / qty);
    }

    const [invPart, methodPart] = (purchase.lemon_order_id || '').split('|');
    const invoiceNumber = invPart && invPart.startsWith('INV-')
      ? invPart
      : `INV-${purchase.id.slice(-6).toUpperCase()}`;
    const paymentMethod = methodPart || 'CASH';
    const deliveryType  = purchase.added_by === 'onspot_eticket' ? 'eticket' : 'physical';

    const pdfBuffer = await generateInvoicePDF({
      invoiceNumber,
      createdAt:     purchase.created_at,
      buyerName:     purchase.buyer_name,
      buyerEmail:    purchase.buyer_email,
      buyerPhone:    purchase.buyer_phone,
      eventName:     purchase.events?.name,
      eventVenue:    purchase.events?.venue,
      eventDate:     purchase.events?.date,
      categoryName,
      quantity:      qty,
      unitPrice,
      discount:      Math.max(0, unitPrice * qty - Number(purchase.total_amount)),
      totalAmount:   Number(purchase.total_amount),
      paymentMethod,
      deliveryType,
      seatNumbers:   (purchase.tickets || []).map(t => t.seat_number),
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${invoiceNumber}.pdf"`);
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Invoice PDF download error:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /admin/on-spot-billing/:id — delete an on-spot invoice (admin only)
router.delete('/on-spot-billing/:id', requireAdmin, async (req, res) => {
  try {
    const { data: purchase, error: fetchErr } = await supabase
      .from('purchases')
      .select('*, tickets(id, scanned, seat_category_id)')
      .eq('id', req.params.id)
      .in('added_by', ['onspot_physical', 'onspot_eticket'])
      .single();

    if (fetchErr || !purchase) {
      return res.status(404).json({ error: 'On-spot invoice not found' });
    }

    const tickets = purchase.tickets || [];
    if (tickets.some(t => t.scanned)) {
      return res.status(400).json({ error: 'Cannot delete invoice: one or more tickets were already scanned at the gate' });
    }

    // If E-Tickets were minted, delete them and restore sold_seats
    if (tickets.length > 0) {
      const catId = tickets[0].seat_category_id || purchase.category_id;
      const { error: delTicketsErr } = await supabase
        .from('tickets')
        .delete()
        .eq('purchase_id', purchase.id);
      if (delTicketsErr) throw delTicketsErr;

      if (catId) {
        await releaseSeatsAtomic(catId, tickets.length);
      }
    }

    const { error: delErr } = await supabase
      .from('purchases')
      .delete()
      .eq('id', purchase.id);

    if (delErr) throw delErr;
    res.json({ success: true });
  } catch (err) {
    console.error('Delete on-spot invoice error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/tickets/scanned-report?eventId=... — combined scan report across ALL devices (admin + scanner)
router.get('/tickets/scanned-report', async (req, res) => {
  try {
    const { eventId } = req.query;

    const [eTickets, pTickets, batches] = await Promise.all([
      fetchAllAdminRows(() => {
        let q = supabase
          .from('tickets')
          .select('id, purchase_id, seat_number, buyer_name, buyer_email, buyer_phone, scanned, scanned_at, event_id, events(name), seat_categories(name), purchases(added_by, total_amount)')
          .eq('scanned', true)
          .order('scanned_at', { ascending: false });
        if (eventId) q = q.eq('event_id', eventId);
        return q;
      }),
      fetchAllAdminRows(() => {
        let q = supabase
          .from('physical_tickets')
          .select('id, batch_id, serial_code, status, scanned, scanned_at, activated_by, assigned_to, event_id, events(name), seat_categories(name)')
          .eq('scanned', true)
          .order('scanned_at', { ascending: false });
        if (eventId) q = q.eq('event_id', eventId);
        return q;
      }),
      fetchAllAdminRows(() => {
        let q = supabase
          .from('physical_ticket_batches')
          .select('id, batch_ref, batch_tag, assigned_to');
        if (eventId) q = q.eq('event_id', eventId);
        return q;
      }),
    ]);

    const batchMap = {};
    (batches || []).forEach(b => { batchMap[b.id] = b; });

    const combined = [
      ...eTickets.map(t => {
        const isPr = t.purchases?.added_by === 'pr_comp' || Number(t.purchases?.total_amount) === 0;
        return {
          ticketType: 'E-Ticket',
          seat:       t.seat_number || '—',
          buyerName:  t.buyer_name || '—',
          category:   t.seat_categories?.name || '—',
          event:      t.events?.name || '—',
          batchTag:   isPr ? 'pr' : 'paid',
          assignedTo: '',
          batchRef:   '',
          scannedAt:  t.scanned_at,
        };
      }),
      ...pTickets.map(t => {
        const b = batchMap[t.batch_id] || {};
        return {
          ticketType: 'Physical',
          seat:       t.serial_code || '—',
          buyerName:  'Physical Holder',
          category:   t.seat_categories?.name || '—',
          event:      t.events?.name || '—',
          batchTag:   b.batch_tag || 'paid',
          assignedTo: t.assigned_to || b.assigned_to || '',
          batchRef:   b.batch_ref || '',
          scannedAt:  t.scanned_at,
        };
      }),
    ].sort((a, b) => new Date(b.scannedAt || 0) - new Date(a.scannedAt || 0));

    res.json({ total: combined.length, scans: combined });
  } catch (err) {
    console.error('Scanned report error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// ACCESS KEYS MANAGEMENT — admin only
// Allows generating named Admin (with optional no-timer persistent mode)
// and Scanner (always 1-hour timer) keys, plus instant revocation.
// ============================================================
router.get('/keys', requireAdmin, async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from('admin_access_keys')
      .select('id, label, role, key_prefix, never_expires, is_active, created_by, last_used_at, created_at')
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    console.error('List keys error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/keys', requireAdmin, async (req, res) => {
  try {
    const crypto = require('crypto');
    const { label, role = 'admin', neverExpires = false } = req.body || {};
    const cleanLabel = String(label || '').trim();
    if (!cleanLabel) return res.status(400).json({ error: 'Key label is required (e.g. "My iPhone", "Gate 1")' });
    if (!['admin', 'scanner'].includes(role)) {
      return res.status(400).json({ error: 'Role must be admin or scanner' });
    }

    const prefixTag = role === 'admin' ? 'ft_adm_' : 'ft_scn_';
    const rawKey    = prefixTag + crypto.randomBytes(16).toString('hex');
    const keyHash   = crypto.createHash('sha256').update(rawKey).digest('hex');
    const keyPrefix = rawKey.slice(0, 14) + '…';
    const isPersistent = role === 'admin' ? Boolean(neverExpires) : false;

    const { data, error } = await supabase
      .from('admin_access_keys')
      .insert({
        label:         cleanLabel,
        role,
        key_hash:      keyHash,
        key_prefix:    keyPrefix,
        never_expires: isPersistent,
        is_active:     true,
        created_by:    req.adminAccount || 'admin',
      })
      .select('id, label, role, key_prefix, never_expires, is_active, created_by, last_used_at, created_at')
      .single();

    if (error) throw error;
    res.status(201).json({ key: data, plainKey: rawKey });
  } catch (err) {
    console.error('Create key error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.patch('/keys/:id/revoke', requireAdmin, async (req, res) => {
  try {
    const { data: keyRow, error: fErr } = await supabase
      .from('admin_access_keys')
      .select('id, label')
      .eq('id', req.params.id)
      .single();
    if (fErr || !keyRow) return res.status(404).json({ error: 'Key not found' });

    const { error: uErr } = await supabase
      .from('admin_access_keys')
      .update({ is_active: false })
      .eq('id', keyRow.id);
    if (uErr) throw uErr;

    // Revoke any active sessions issued for this key label
    Promise.resolve(
      supabase.from('admin_sessions').update({ revoked: true }).eq('admin_account', keyRow.label)
    ).catch(() => {});

    res.json({ success: true });
  } catch (err) {
    console.error('Revoke key error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// AUDIT LOGS — admin only
// Unified activity feed of prints, voids, key changes & approvals
// ============================================================
router.get('/audit-logs', requireAdmin, async (_req, res) => {
  try {
    const [printsRes, voidTicketsRes, voidPhysRes, keysRes, reviewsRes] = await Promise.all([
      supabase.from('physical_batch_print_logs').select('*').order('printed_at', { ascending: false }).limit(80),
      supabase.from('tickets').select('id, seat_number, buyer_name, voided_by, voided_at, seat_released, events(name)').eq('voided', true).order('voided_at', { ascending: false }).limit(80),
      supabase.from('physical_tickets').select('id, serial_code, voided_by, voided_at, events(name)').eq('status', 'void').order('voided_at', { ascending: false }).limit(80),
      supabase.from('admin_access_keys').select('id, label, role, is_active, never_expires, created_by, created_at').order('created_at', { ascending: false }).limit(50),
      supabase.from('purchases').select('id, buyer_name, status, reviewed_by, reviewed_at, total_amount, events(name)').order('created_at', { ascending: false }).limit(120),
    ]);

    const logs = [];

    (printsRes.data || []).forEach(l => logs.push({
      id:        `print-${l.id}`,
      type:      'batch_print',
      actor:     l.printed_by || 'admin',
      action:    `Printed physical batch ${l.batch_ref || l.batch_id}`,
      detail:    'PDF downloaded',
      timestamp: l.printed_at,
    }));

    (voidTicketsRes.data || []).forEach(t => logs.push({
      id:        `void-et-${t.id}`,
      type:      'ticket_void',
      actor:     t.voided_by || 'admin',
      action:    `Voided E-Ticket ${t.seat_number || t.id} (${t.buyer_name || 'Guest'})`,
      detail:    `${t.events?.name || 'Event'}${t.seat_released ? ' · Seat released' : ''}`,
      timestamp: t.voided_at,
    }));

    (voidPhysRes.data || []).forEach(t => logs.push({
      id:        `void-pt-${t.id}`,
      type:      'physical_void',
      actor:     t.voided_by || 'admin',
      action:    `Voided Physical Ticket ${t.serial_code}`,
      detail:    t.events?.name || 'Event',
      timestamp: t.voided_at,
    }));

    (keysRes.data || []).forEach(k => logs.push({
      id:        `key-${k.id}`,
      type:      'access_key',
      actor:     k.created_by || 'admin',
      action:    `${k.is_active ? 'Created' : 'Revoked'} ${k.role} key "${k.label}"`,
      detail:    k.never_expires ? 'Persistent (No Timer)' : (k.role === 'scanner' ? '1-hour timer' : '12-hour session'),
      timestamp: k.created_at,
    }));

    (reviewsRes.data || []).filter(r => r.reviewed_at).forEach(r => logs.push({
      id:        `rev-${r.id}`,
      type:      'order_review',
      actor:     r.reviewed_by || 'admin',
      action:    `Marked order for ${r.buyer_name} as ${String(r.status || '').toUpperCase()}`,
      detail:    `${r.events?.name || 'Event'} · PKR ${Number(r.total_amount || 0).toLocaleString()}`,
      timestamp: r.reviewed_at,
    }));

    logs.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
    res.json(logs.slice(0, 200));
  } catch (err) {
    console.error('Audit logs error:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
