const express  = require('express');
const router   = express.Router();
const multer   = require('multer');
const { v4: uuidv4 } = require('uuid');
const supabase = require('../lib/supabase');
const { generateTicketsAndSendEmails } = require('../services/ticketService');
const { generateSeparateTicketPDFsZip, generateTicketPDF, generateInvoicePDF } = require('../services/pdfService');
const { generateEventPassPDF, generateEventPassZip } = require('../services/passService');
const { sendOnSpotInvoiceEmail } = require('../services/emailService');

const uploadPassTemplate = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 10 * 1024 * 1024 },
});

// ============================================================
// AUTH MIDDLEWARE
// ============================================================
const adminAuth = (req, res, next) => {
  const key = req.headers['x-admin-key'];
  if (!key) return res.status(401).json({ error: 'Unauthorized' });

  if (key === process.env.ADMIN_SECRET_KEY) {
    req.role = 'admin';
    req.adminAccount = 'admin';
    return next();
  }
  if (key === process.env.ADMIN2_SECRET_KEY) {
    req.role = 'admin';
    req.adminAccount = 'admin2';
    return next();
  }

  if (key === process.env.SCANNER_SECRET_KEY) {
    req.role = 'scanner';
    return next();
  }

  return res.status(401).json({ error: 'Unauthorized' });
};

const requireAdmin = (req, res, next) => {
  if (req.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  next();
};

router.use(adminAuth);

// ============================================================
// ME — returns role so frontend knows what to show
// ============================================================
router.get('/me', (req, res) => {
  res.json({ role: req.role });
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
      fetchAllAdminRows(() => supabase.from('tickets').select('id, event_id, scanned, voided').order('id')),
      fetchAllAdminRows(() => supabase.from('physical_tickets').select('id, status, scanned, event_id').order('id')),
    ]);

    const events         = eventsRes.data     || [];

    const purchases   = eventId ? allPurchases.filter(p => p.event_id === eventId)   : allPurchases;
    const tickets     = eventId ? allTickets.filter(t => t.event_id === eventId)     : allTickets;
    const physTickets = eventId ? allPhysTickets.filter(t => t.event_id === eventId) : allPhysTickets;

    const totalRevenue = purchases
      .filter(p => p.status === 'completed')
      .reduce((sum, p) => sum + Number(p.total_amount), 0);

    // ── E-Ticket stats ──────────────────────────────────────
    const totalETickets     = tickets.length;
    const scannedETickets   = tickets.filter(t => t.scanned).length;
    const voidedETickets    = tickets.filter(t => t.voided).length;
    const remainingETickets = Math.max(0, totalETickets - scannedETickets - voidedETickets);
    const activeEvents      = events.filter(e => e.is_active).length;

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
      // E-Ticket section
      totalTickets:     totalETickets,
      scannedTickets:   scannedETickets,
      voidedTickets:    voidedETickets,
      remainingTickets: remainingETickets,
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

router.post('/events', requireAdmin, async (req, res) => {
  try {
    const { name, description, image_url, date, end_time, venue, is_featured, categories, discounts } = req.body;

    if (!name || !date || !venue) {
      return res.status(400).json({ error: 'name, date and venue are required' });
    }

    const { data: event, error: eventError } = await supabase
      .from('events')
      .insert({ name, description, image_url, date, end_time: end_time || null, venue, is_featured: is_featured || false, discounts: discounts || [] })
      .select()
      .single();

    if (eventError) throw eventError;

    if (categories && categories.length > 0) {
      const rows = categories.map(c => ({
        event_id:    event.id,
        name:        c.name,
        price:       c.price,
        service_fee: c.service_fee ?? 220,
        total_seats: c.total_seats
      }));

      const { error: catError } = await supabase
        .from('seat_categories')
        .insert(rows);

      if (catError) throw catError;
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

    const { error: eventError } = await supabase
      .from('events')
      .update({ name, description, image_url, date, end_time: end_time || null, venue, is_active, is_featured: is_featured ?? false, discounts: discounts || [] })
      .eq('id', req.params.id);

    if (eventError) throw eventError;

    if (categories && categories.length > 0) {
      for (const cat of categories) {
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
            .update({ name: cat.name, price: cat.price, service_fee: cat.service_fee ?? 220, total_seats: cat.total_seats })
            .eq('id', cat.id);
        } else {
          await supabase
            .from('seat_categories')
            .insert({ event_id: req.params.id, name: cat.name, price: cat.price, service_fee: cat.service_fee ?? 220, total_seats: cat.total_seats });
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
    const { eventId } = req.query;

    let query = supabase
      .from('purchases')
      .select(`
        *,
        events (name, date, venue),
        tickets (id, seat_number, scanned, seat_categories(name, price))
      `)
      .neq('status', 'event_pass')
      .or('added_by.is.null,added_by.neq.onspot_physical')
      .order('created_at', { ascending: false });

    if (eventId) query = query.eq('event_id', eventId);

    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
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
    } = req.body;

    const shouldEmail = sendEmail !== false;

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

    const available = category.total_seats - category.sold_seats;
    if (Number(quantity) > available) {
      return res.status(400).json({ error: `Only ${available} seat(s) available` });
    }

    // Create a completed purchase record (no payment — comp ticket)
    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .insert({
        buyer_name:   buyerName,
        buyer_email:  effectiveEmail,
        buyer_phone:  buyerPhone || '',
        event_id:     eventId,
        total_amount: 0,
        status:       'completed',
        added_by:     req.adminAccount,
      })
      .select()
      .single();

    if (purchaseError) throw purchaseError;

    // Increment sold_seats
    const { error: seatError } = await supabase
      .from('seat_categories')
      .update({ sold_seats: category.sold_seats + Number(quantity) })
      .eq('id', categoryId);

    if (seatError) throw seatError;

    // Generate tickets, optionally build PDF & send confirmation email
    const tickets = await generateTicketsAndSendEmails({
      purchaseId:  purchase.id,
      eventId,
      categoryId,
      quantity:    Number(quantity),
      buyerName,
      buyerEmail:  effectiveEmail,
      buyerPhone:  buyerPhone || '',
      totalAmount: 0,
      sendEmail:   shouldEmail,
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
    const zipBuffer = await generateSeparateTicketPDFsZip(tickets, event, category);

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

    const { data: category, error: catError } = await supabase
      .from('seat_categories')
      .select('*')
      .eq('id', purchase.category_id)
      .single();

    if (catError || !category) {
      return res.status(404).json({ error: 'Seat category not found' });
    }

    const available = category.total_seats - category.sold_seats;
    if (purchase.quantity > available) {
      return res.status(400).json({ error: `Only ${available} seat(s) left — cannot verify this order` });
    }

    const { error: updateError } = await supabase
      .from('purchases')
      .update({ status: 'completed' })
      .eq('id', purchase.id);

    if (updateError) throw updateError;

    const { error: seatError } = await supabase
      .from('seat_categories')
      .update({ sold_seats: category.sold_seats + purchase.quantity })
      .eq('id', category.id);

    if (seatError) throw seatError;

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
    });

    res.json({ ...purchase, status: 'completed', tickets });
  } catch (err) {
    console.error('Verify WhatsApp order error:', err);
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
      .select('id, status, buyer_name, total_amount')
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
    });

    res.json({ success: true, message: `Tickets resent to ${purchase.buyer_email}` });
  } catch (err) {
    console.error('Resend email error:', err);
    res.status(500).json({ error: err.message });
  }
});

// VOID E-TICKET — admin only
// PATCH /admin/tickets/:id/void
// Voids a specific e-ticket (e.g. after customer refund).
// Only tickets that have NOT been scanned at the gate can be voided.
// ============================================================
router.patch('/tickets/:id/void', requireAdmin, async (req, res) => {
  try {
    const { data: ticket, error: fetchErr } = await supabase
      .from('tickets')
      .select('id, voided, scanned, buyer_name, seat_number, purchase_id')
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
        voided:    true,
        voided_at: new Date().toISOString(),
        voided_by: req.adminAccount || 'admin',
      })
      .eq('id', ticket.id);

    if (updateErr) throw updateErr;

    console.log(`⚠️ Ticket ${ticket.seat_number} (${ticket.buyer_name}) voided by ${req.adminAccount}`);
    res.json({ success: true, ticketId: ticket.id, seatNumber: ticket.seat_number });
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
    if (deliveryType === 'eticket') {
      const available = category.total_seats - category.sold_seats;
      if (qty > available) {
        return res.status(400).json({ error: `Only ${available} seat(s) available` });
      }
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

    if (purchaseError) throw purchaseError;

    let issuedTickets = [];
    let ticketPdfBuffer = null;

    if (deliveryType === 'eticket') {
      const { error: seatError } = await supabase
        .from('seat_categories')
        .update({ sold_seats: category.sold_seats + qty })
        .eq('id', categoryId);

      if (seatError) throw seatError;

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

// DELETE /admin/on-spot-billing/:id — delete an on-spot invoice (admin + scanner)
router.delete('/on-spot-billing/:id', async (req, res) => {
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
        const { data: cat } = await supabase
          .from('seat_categories')
          .select('sold_seats')
          .eq('id', catId)
          .single();
        if (cat) {
          await supabase
            .from('seat_categories')
            .update({ sold_seats: Math.max(0, Number(cat.sold_seats || 0) - tickets.length) })
            .eq('id', catId);
        }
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

    const [eTickets, pTickets] = await Promise.all([
      fetchAllAdminRows(() => {
        let q = supabase
          .from('tickets')
          .select('id, seat_number, buyer_name, buyer_email, buyer_phone, scanned, scanned_at, event_id, events(name), seat_categories(name)')
          .eq('scanned', true)
          .order('scanned_at', { ascending: false });
        if (eventId) q = q.eq('event_id', eventId);
        return q;
      }),
      fetchAllAdminRows(() => {
        let q = supabase
          .from('physical_tickets')
          .select('id, serial_code, status, scanned, scanned_at, activated_by, event_id, events(name), seat_categories(name)')
          .eq('scanned', true)
          .order('scanned_at', { ascending: false });
        if (eventId) q = q.eq('event_id', eventId);
        return q;
      }),
    ]);

    const combined = [
      ...eTickets.map(t => ({
        ticketType: 'E-Ticket',
        seat:       t.seat_number || '—',
        buyerName:  t.buyer_name || '—',
        category:   t.seat_categories?.name || '—',
        event:      t.events?.name || '—',
        scannedAt:  t.scanned_at,
      })),
      ...pTickets.map(t => ({
        ticketType: 'Physical',
        seat:       t.serial_code || '—',
        buyerName:  'Physical Holder',
        category:   t.seat_categories?.name || '—',
        event:      t.events?.name || '—',
        scannedAt:  t.scanned_at,
      })),
    ].sort((a, b) => new Date(b.scannedAt || 0) - new Date(a.scannedAt || 0));

    res.json({ total: combined.length, scans: combined });
  } catch (err) {
    console.error('Scanned report error:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
