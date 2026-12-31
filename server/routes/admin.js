const {packageSize,personFee,packageFields}=require('../services/pricing')
const express  = require('express');
const router   = express.Router();
const multer   = require('multer');
const {receiveProof,cleanProof}=require('../services/paymentProof');
const supabase = require('../lib/supabase');
const { createSession, revokeSession, extractToken, adminAuth, requireAdmin, checkLoginLockout, recordLoginFailure, clearLoginFailures } = require('../lib/auth');
const { getClientIp } = require('../lib/rateLimit');
const { generateTicketsAndSendEmails } = require('../services/ticketService');
const { generateSeparateTicketPDFsZip } = require('../services/pdfService');
const { generateEventPassPDF, generateEventPassZip } = require('../services/passService');
const { sendCorrectionRequestEmail, sendTransferRejectionEmail, sendWaitlistAvailableEmail, sendPostEventRecapEmail, sendEventPromoEmail } = require('../services/emailService');
const { expireUnpaidHolds } = require('../services/inventoryService');

const uploadPassTemplate = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 10 * 1024 * 1024 },
});

// ============================================================
// AUTH — short-lived, revocable server sessions
// ============================================================
router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next()});
router.post('/login', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const lock = await checkLoginLockout(ip);
    if (lock.locked) {
      return res.status(429).json({ error: `Too many failed login attempts. Try again in ${lock.mins} minute(s).` });
    }

    const { key } = req.body || {};
    const session = await createSession(key,req.body?.code);
    if (!session) {
      const failState = await recordLoginFailure(ip);
      const remaining = Math.max(0, 5 - failState.count);
      return res.status(401).json({
        error: remaining > 0
          ? `Invalid key or authenticator code. ${remaining} attempt(s) left before 15-min lockout.`
          : 'Too many failed login attempts. Locked for 15 minutes.',
      });
    }
    await clearLoginFailures(ip);

    const PERSISTENT_MS = 30 * 24 * 60 * 60 * 1000;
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
    res.status(503).json({error:'Sign-in temporarily unavailable.'});
  }
});

router.post('/logout', async (req, res) => {
  const token = extractToken(req) || req.headers['x-admin-key'] || '';
  try { await revokeSession(token); } catch { return res.status(503).json({error:'Could not revoke session. Retry logout.'}); }
  res.clearCookie('ft_admin_session');
  res.json({ ok: true });
});

router.use(adminAuth);
router.use(require('./orderOperations'));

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
const finance = require('../services/finance');
router.get(['/dashboard','/closing.pdf'],requireAdmin,async(req,res)=>{
  try {
    const range = ['today','7d','all'].includes(req.query.range) ? req.query.range : 'all';
    const d=await finance.report(req.query.eventId, range);
    if(req.path==='/closing.pdf') return finance.closingPdf(res,d,req.query.eventId,req.query.format==='json');
    res.json(d);
  }catch(err){if(!res.headersSent)res.status(500).json({error:'Report unavailable'});else res.end()}
});

router.post('/alerts/retry', requireAdmin, async (_req, res) => {
  try {
    await require('../services/orderAlerts').retryAlerts();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/waitlist-ready', requireAdmin, async (_req, res) => {
  try {
    const [{ data: waitlist, error: wErr }, { data: cats, error: cErr }] = await Promise.all([
      supabase.from('event_waitlist').select('id, event_id, category_id').eq('notified', false),
      supabase.from('seat_categories').select('id, event_id, name, people_per_package, total_seats, sold_seats, events(id, name, is_active)'),
    ]);
    if (wErr) throw wErr;
    if (cErr) throw cErr;
    const catMap = new Map((cats || []).map(c => [c.id, c]));
    const readyMap = new Map();
    for (const w of waitlist || []) {
      const cat = catMap.get(w.category_id);
      if (!cat || !cat.events?.is_active) continue;
      const avail = Number(cat.total_seats || 0) - Number(cat.sold_seats || 0);
      if (avail < packageSize(cat)) continue;
      if (!readyMap.has(w.event_id)) {
        readyMap.set(w.event_id, { eventId: w.event_id, eventName: cat.events.name, waiting: 0, seatsAvailable: 0, categories: new Set() });
      }
      const entry = readyMap.get(w.event_id);
      entry.waiting++;
      entry.categories.add(cat.name);
      entry.seatsAvailable += avail;
    }
    res.json([...readyMap.values()].map(r => ({ ...r, categories: [...r.categories] })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/collections',requireAdmin,async(req,res)=>{
  try{
    const {eventId,seller,amount,reference}=req.body||{};
    if(typeof eventId!=='string'||!eventId||typeof seller!=='string'||!seller.trim()||
      !Number.isSafeInteger(amount)||amount===0||Math.abs(amount)>100000000||
      typeof reference!=='string'||!/^[-a-zA-Z0-9 /_.]{3,64}$/.test(reference.trim()))
      return res.status(400).json({error:'Choose a distributor and enter whole PKR and a receipt reference.'});
    const d=await finance.report(eventId);
    if(!d.distributors.some(r=>r.seller===seller)) return res.status(409).json({error:'Refresh this distributor list.'});
    const selected=d.distributors.find(r=>r.seller===seller);
    if(amount<0 && -amount>selected.received) return res.status(409).json({error:'Reversal exceeds collections.'});
    const {error}=await supabase.from('ft_collections').insert({event_id:eventId,seller,amount,reference:reference.trim().toUpperCase(),actor:req.adminAccount});
    if(error?.code==='P0001') return res.status(409).json({error:'Check current distributor balance.'});
    if(error?.code==='23505') return res.status(409).json({error:'Receipt already recorded for this event.'});
    if(error) throw error;
    res.status(201).json({ok:true});
  }catch{res.status(500).json({error:'Could not save receipt'})}
});

router.get('/events', async (req, res) => {
  try {
    if(req.role==='scanner'){
      const {data,error}=await supabase.from('events').select('id,name,date,end_time,venue,is_active').order('date',{ascending:false});
      if(error) throw error;
      return res.json(data.filter(e=>!req.eventScope||req.eventScope===e.id).map(({id,name,date,end_time,venue,is_active})=>({id,name,date,end_time,venue,is_active,locked:!!req.eventScope})));
    }
    const {data,error}=await supabase.from('events').select('*, seat_categories(*)').order('date',{ascending:false});
    if(error) throw error;
    res.json(data);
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
    event_type:String(body.event_type||'').trim().slice(0,50)||null,
    early_percent:Number(body.early_percent||0),
    early_limit: Number(body.early_percent)?body.early_limit||null:null,
    early_until: Number(body.early_percent)?body.early_until||null:null,
    dynamic_qr: body.dynamic_qr === true,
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

    const invalidOffer=require('../services/pricing').validate(req.body)
    if(invalidOffer)return res.status(400).json({error:invalidOffer})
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
        group_min_qty: Math.max(0, Number(req.body.group_min_qty || 0)),
        group_discount_percent: Math.min(100, Math.max(0, Number(req.body.group_discount_percent || 0))),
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
        service_fee: c.service_fee ?? 220, ...packageFields(c),
        total_seats: c.total_seats,
        sort_order:  c.sort_order ?? idx,
        is_hidden:   Boolean(c.is_hidden),
        unlock_code: c.unlock_code ? String(c.unlock_code).trim() : null,
        price_phases: Array.isArray(c.price_phases) ? c.price_phases.filter(p => p && Number(p.price) >= 0) : [],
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

    const invalidOffer=require('../services/pricing').validate(req.body)
    if(invalidOffer)return res.status(400).json({error:invalidOffer})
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
        group_min_qty: Math.max(0, Number(req.body.group_min_qty || 0)),
        group_discount_percent: Math.min(100, Math.max(0, Number(req.body.group_discount_percent || 0))),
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
          const {error:categoryError}=await supabase
            .from('seat_categories')
            .update({ name: cat.name, price: cat.price, service_fee: cat.service_fee ?? 220, ...packageFields(cat), total_seats: cat.total_seats, sort_order: sortOrder, is_hidden: Boolean(cat.is_hidden), unlock_code: cat.unlock_code ? String(cat.unlock_code).trim() : null, price_phases: Array.isArray(cat.price_phases) ? cat.price_phases.filter(p => p && Number(p.price) >= 0) : [] })
            .eq('id', cat.id).eq('event_id',req.params.id);
          if(categoryError)throw categoryError
        } else {
          const {error:categoryError}=await supabase
            .from('seat_categories')
            .insert({ event_id: req.params.id, name: cat.name, price: cat.price, service_fee: cat.service_fee ?? 220, ...packageFields(cat), total_seats: cat.total_seats, sort_order: sortOrder, is_hidden: Boolean(cat.is_hidden), unlock_code: cat.unlock_code ? String(cat.unlock_code).trim() : null, price_phases: Array.isArray(cat.price_phases) ? cat.price_phases.filter(p => p && Number(p.price) >= 0) : [] });
          if(categoryError)throw categoryError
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
        event_type: src.event_type, max_tickets_per_order:src.max_tickets_per_order,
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
        service_fee: c.service_fee ?? 220, ...packageFields(c),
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
router.post('/purchases/:id/retry-alert',requireAdmin,async(req,res)=>{
  const {data}=await supabase.from('purchases').select('id,transfer_ref,status,alert_status,alert_id,total_amount,quantity')
    .eq('id',req.params.id).eq('alert_status','failed').in('status',['under_review','whatsapp_pending']).maybeSingle();
  if(!data) return res.status(409).json({error:'No failed alert pending.'});
  const ok=await require('../services/orderAlerts').notifyOrder(data);
  if(!ok) return res.status(503).json({error:'Check the alert inbox and SMTP configuration.'});
  res.json({ok});
});

router.get('/purchases', requireAdmin, async (req, res) => {
  try {
    await expireUnpaidHolds();
    const { eventId } = req.query;

    const data=await fetchAllAdminRows(()=>{
    let query = supabase
      .from('purchases')
      .select(`
        *,
        events (name, date, venue),
        seat_categories (name, price, service_fee),
        tickets (id, seat_number, scanned, scanned_at, voided, voided_at, ft_suspended, refund_status, refund_ref, seat_categories(name, price, service_fee))
      `)
      .neq('status', 'event_pass')
      .or('added_by.is.null,added_by.neq.onspot_physical')
      .order('created_at', { ascending: false });

    if (eventId) query = query.eq('event_id', eventId);

    return query.order('id');
    });
    const rows = (data||[]).filter(p=>!finance.legacy(p));
    const matches = require('../services/paymentMatches')(rows);
    const risks = require('../services/orderRisk')(rows);
    const nowMs = Date.now();
    const enriched = rows.map(p => {
      const is_overdue =
        (p.status === 'under_review' && p.proof_submitted_at && (nowMs - new Date(p.proof_submitted_at).getTime()) > 60 * 60 * 1000) ||
        (p.status === 'awaiting_transfer' && p.hold_expires_at && new Date(p.hold_expires_at).getTime() < nowMs);
      const tList = p.tickets || [];
      const totalCount = tList.length > 0 ? tList.length : Number(p.quantity || 1);
      const voidedTicketCount = tList.filter(t => t.voided).length;
      const activeTicketCount = Math.max(0, totalCount - voidedTicketCount);
      const grossAmt = Number(p.total_amount || 0);
      const isFreeOrPr = grossAmt === 0 || p.added_by === 'pr_comp';
      const feePerUnit = isFreeOrPr ? 0 : Number(p.fee_per_person ?? p.seat_categories?.service_fee ?? tList[0]?.seat_categories?.service_fee ?? 220);
      const grossServiceFee = isFreeOrPr ? 0 : Math.min(grossAmt, feePerUnit * totalCount);
      const grossTicketSales = Math.max(0, grossAmt - grossServiceFee);
      const netTicketSales = totalCount ? Math.round((grossTicketSales * activeTicketCount) / totalCount) : 0;
      const netServiceFee = totalCount ? Math.round((grossServiceFee * activeTicketCount) / totalCount) : 0;
      const netAmount = netTicketSales + netServiceFee;
      const {access_token,alert_id,proof_digest,pos_session_id,...safePurchase}=p;
      return {
        ...safePurchase,
        ...matches(p),
        risk_signals:risks(p),
        is_overdue,
        activeTicketCount,
        voidedTicketCount,
        grossTicketSales,
        grossServiceFee,
        netTicketSales,
        netServiceFee,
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
    if (!Number.isSafeInteger(qty) || qty<1 || qty>1000 || category.event_id!==eventId)
      return res.status(400).json({error:'Check quantity and category for this event.'});
    const size=packageSize(category)
    if(qty%size) return res.status(400).json({error:'Select a complete ticket package.'})
    const fee=isPrTicket?0:personFee(category)
    // Keep the existing all-inclusive price for single manual sales.
    const manualAmount=isPrTicket?0:Number(category.price)*(qty/size)+(size>1?fee*qty:0);
    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .insert({
        buyer_name:   buyerName,
        buyer_email:  effectiveEmail.toLowerCase(),
        buyer_phone:  buyerPhone || '',
        event_id:     eventId,
        category_id:  categoryId,
        quantity:     qty,
        managed_checkout:true,
        total_amount: manualAmount, people_per_package:size, fee_per_person:fee,
        status:       'completed',
        added_by:     isPrTicket ? 'pr_comp' : 'manual',
        reviewed_by:req.adminAccount,reviewed_at:new Date().toISOString(),
      })
      .select()
      .single();

    if (purchaseError) {
      if (purchaseError.code==='P0001') return res.status(400).json({error:purchaseError.message});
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
      totalAmount: manualAmount,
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
router.patch('/purchases/:id/verify-whatsapp', requireAdmin, receiveProof, async (req, res) => {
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

    if(req.body.bankChecked!=='true') return res.status(400).json({error:'Confirm the transfer in your account first.'});
    const image=await cleanProof(req.file.buffer);
    if(!image) return res.status(400).json({error:'Invalid JPG or PNG screenshot.'});
    const path='proofs/'+purchase.id+'-'+require('crypto').randomUUID()+'.jpg';
    const bucket=supabase.storage.from('payment-proofs');
    const uploaded=await bucket.upload(path,image,{contentType:'image/jpeg',upsert:false});
    if(uploaded.error) return res.status(503).json({error:'Proof storage unavailable. Retry later.'});
    const { data: lockedRows, error: updateError } = await supabase
      .from('purchases')
      .update({
        status:      'completed',
        transaction_ref:req.paymentRef,
        proof_digest:require('crypto').createHash('sha256').update(image).digest('hex'),
        proof_storage_path:path,
        proof_mime_type:'image/jpeg',
        proof_submitted_at:new Date().toISOString(),
        reviewed_by: req.adminAccount,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', purchase.id)
      .eq('status', 'whatsapp_pending')
      .select();

    if (updateError?.code==='23505' || updateError?.code==='P0001' || (!updateError && !lockedRows?.length)) await bucket.remove([path]);
    if (updateError) {
      if (updateError.code==='23505') return res.status(409).json({error:'Receipt image or reference already approved.'});
      if (updateError.code==='P0001') return res.status(400).json({error:updateError.message});
      throw updateError;
    }
    if (!lockedRows || lockedRows.length === 0) {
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
          hold_expires_at: new Date(Date.now()+2*3600000).toISOString(),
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
          ? `${clientBase}/events/${evSlug}#order=${purchase.id}&token=${purchase.access_token}`
          : '';
        await sendCorrectionRequestEmail({
          buyerEmail:    purchase.buyer_email,
          buyerName:     purchase.buyer_name,
          eventName:     ev?.name || 'Faisalabad Times Event',
          transferRef:   purchase.transfer_ref || purchase.id.slice(-8).toUpperCase(),
          reason:        trimmedReason,
          returnUrl,
          totalAmount:   purchase.total_amount,
          holdExpiresAt: updated.hold_expires_at,
        });
      } catch (mailErr) {
        console.warn('Correction email warning:', mailErr.message);
      }

      return res.json(updated);
    }

    if (action === 'reject') {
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

    if(purchase.status!=='under_review' || !purchase.proof_submitted_at || req.body.bankChecked!==true)
      return res.status(409).json({error:'Review the submitted proof and confirm the bank receipt.'});
    const stored=await supabase.storage.from('payment-proofs').download(purchase.proof_storage_path);
    if(stored.error || !stored.data || !await cleanProof(Buffer.from(await stored.data.arrayBuffer())))
      return res.status(409).json({error:'Payment screenshot unavailable. Request a correction before approving.'});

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

    if (purchase.status!=='under_review') return res.status(409).json({error:'A new proof submission is required before approval.'});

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
      .eq('proof_storage_path', purchase.proof_storage_path)
      .select();

    if (lockErr) {
      if (String(lockErr.message || '').toLowerCase().includes('unique') || String(lockErr.message || '').toLowerCase().includes('duplicate')) {
        return res.status(409).json({ error: `Receipt image or reference already approved` });
      }
      throw lockErr;
    }

    if (!locked || locked.length === 0) {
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

    if (purchase.status==='completed') return res.status(409).json({error:'Keep the sale record. Void individual tickets instead.'});
    const {data:deleted,error:deleteErr} = await supabase.rpc('ft_delete_order',{p_id:purchase.id,p_status:purchase.status,p_pos:false,p_actor:req.adminAccount});
    if (deleteErr) throw deleteErr;
    if (!deleted) return res.status(409).json({error:'Order changed. Refresh and retry.'});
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

    if (purchase.status !== 'completed' || purchase.added_by==='onspot_physical') {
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

// PATCH /admin/purchases/:id/email — fix buyer email typo & resend e-ticket PDF
router.patch('/purchases/:id/email', requireAdmin, async (req, res) => {
  try {
    const nextEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(nextEmail) || nextEmail.length > 254) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    const { data: purchase, error: pErr } = await supabase
      .from('purchases')
      .select('*')
      .eq('id', req.params.id)
      .single();
    if (pErr || !purchase) return res.status(404).json({ error: 'Purchase not found' });

    const { error: updErr } = await supabase
      .from('purchases')
      .update({ buyer_email: nextEmail })
      .eq('id', purchase.id);
    if (updErr) throw updErr;

    await supabase
      .from('tickets')
      .update({ buyer_email: nextEmail })
      .eq('purchase_id', purchase.id);

    supabase.from('ft_activity').insert({
      actor: req.adminAccount || req.role || 'admin',
      action: 'purchase_email_updated',
      target_type: 'purchase',
      target_id: purchase.id,
      details: { previous: purchase.buyer_email, updated: nextEmail },
    }).then(() => {}).catch(() => {});

    if (purchase.status === 'completed' && purchase.added_by !== 'onspot_physical') {
      await generateTicketsAndSendEmails({
        purchaseId:  purchase.id,
        eventId:     purchase.event_id,
        categoryId:  purchase.category_id,
        quantity:    purchase.quantity,
        buyerName:   purchase.buyer_name,
        buyerEmail:  nextEmail,
        buyerPhone:  purchase.buyer_phone || '',
        totalAmount: purchase.total_amount,
        ticketNames: purchase.ticket_names || [],
        isPr:        purchase.added_by === 'pr_comp',
      });
    }
    res.json({ ok: true, email: nextEmail });
  } catch (err) {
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

// PATCH /admin/tickets/:ticketId/refund — track refund status on voided tickets
router.patch('/tickets/:ticketId/refund', requireAdmin, async (req, res) => {
  try {
    const status = String(req.body?.refundStatus || '').trim();
    if (!['none', 'pending', 'refunded'].includes(status)) {
      return res.status(400).json({ error: 'Invalid refund status' });
    }
    const refundRef = String(req.body?.refundRef || '').trim().slice(0, 80) || null;
    const { data, error } = await supabase
      .from('tickets')
      .update({ refund_status: status, refund_ref: refundRef })
      .eq('id', req.params.ticketId)
      .eq('ft_suspended',false)
      .select('id, refund_status, refund_ref')
      .single();
    if (error) throw error;
    supabase.from('ft_activity').insert({
      actor: req.adminAccount || req.role || 'admin',
      action: 'ticket_refund_updated',
      target_type: 'ticket',
      target_id: req.params.ticketId,
      details: { refundStatus: status, refundRef },
    }).then(() => {}).catch(() => {});
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/events/:id/send-recap — email thank-you + upcoming teaser to completed attendees
router.post('/events/:id/send-recap', requireAdmin, async (req, res) => {
  try {
    const [{ data: ev, error: evErr }, { data: buyers, error: bErr }, { data: upcoming }] = await Promise.all([
      supabase.from('events').select('id, name, date, venue').eq('id', req.params.id).single(),
      supabase.from('purchases').select('buyer_email, buyer_name').eq('event_id', req.params.id).eq('status', 'completed').neq('added_by', 'onspot_physical'),
      supabase.from('events').select('id, name, date, venue').eq('is_active', true).neq('id', req.params.id).gte('date', new Date().toISOString()).order('date', { ascending: true }).limit(3),
    ]);
    if (evErr || !ev) return res.status(404).json({ error: 'Event not found' });
    if (bErr) throw bErr;
    const seen = new Set();
    let sent = 0;
    for (const b of buyers || []) {
      const email = String(b.buyer_email || '').trim().toLowerCase();
      if (!email || seen.has(email)) continue;
      seen.add(email);
      try {
        await sendPostEventRecapEmail({ buyerEmail: email, buyerName: b.buyer_name, eventName: ev.name, upcomingEvents: upcoming || [] });
        sent++;
      } catch {}
    }
    res.json({ ok: true, sent, totalUnique: seen.size });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/events/:id/promote — promote this event to unique previous buyers of other events
router.post('/events/:id/promote', requireAdmin, async (req, res) => {
  try {
    const { data: ev, error: evErr } = await supabase
      .from('events')
      .select('id, name, date, venue, seat_categories(price, is_hidden)')
      .eq('id', req.params.id)
      .single();
    if (evErr || !ev) return res.status(404).json({ error: 'Event not found' });

    const [{ data: pastBuyers }, { data: existingBuyers }] = await Promise.all([
      supabase.from('purchases').select('buyer_email, buyer_name, event_id').eq('status', 'completed').neq('event_id', ev.id).neq('added_by', 'onspot_physical').order('created_at', { ascending: false }).limit(1000),
      supabase.from('purchases').select('buyer_email').eq('event_id', ev.id).in('status', ['completed', 'under_review', 'awaiting_transfer']),
    ]);

    const skip = new Set((existingBuyers || []).map(b => String(b.buyer_email || '').trim().toLowerCase()));
    const visiblePrices = (ev.seat_categories || []).filter(c => !c.is_hidden).map(c => Number(c.price)).filter(Number.isFinite);
    const startingPrice = visiblePrices.length ? Math.min(...visiblePrices) : null;
    const clientBase = (process.env.CLIENT_URL || 'https://www.faisalabadtimes.co').replace(/\/$/, '');
    const eventSlug = String(ev.name || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || ev.id;
    const eventUrl = `${clientBase}/events/${eventSlug}`;

    const seen = new Set();
    let sent = 0;
    for (const b of pastBuyers || []) {
      const email = String(b.buyer_email || '').trim().toLowerCase();
      if (!email || skip.has(email) || seen.has(email)) continue;
      seen.add(email);
      try {
        await sendEventPromoEmail({ buyerEmail: email, buyerName: b.buyer_name, eventName: ev.name, eventDate: ev.date, eventVenue: ev.venue, startingPrice, eventUrl });
        sent++;
      } catch {}
    }
    res.json({ ok: true, sent, totalUnique: seen.size });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/purchases/remind-incomplete — send recovery emails to buyers who haven't uploaded proof
router.post('/purchases/remind-incomplete', requireAdmin, async (req, res) => {
  try {
    const { recoverIncompleteOrders } = require('../services/reminderScheduler');
    const result = await recoverIncompleteOrders(Date.now(), req.body?.eventId || null, {
      manual: true,
      includeReminded: req.body?.includeReminded !== false,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Helper: build deduplicated campaign recipients for an event
async function buildCampaignAudience({ eventId, audience = 'past_buyers', sourceEventId = '', includeReminded = true }) {
  const { data: ev, error: evErr } = await supabase
    .from('events')
    .select('id, name, date, venue, seat_categories(price, is_hidden)')
    .eq('id', eventId)
    .single();
  if (evErr || !ev) throw new Error('Target event not found');

  const { data: existingTarget } = await supabase
    .from('purchases')
    .select('buyer_email, status')
    .eq('event_id', eventId)
    .in('status', ['completed', 'under_review']);
  const alreadyBooked = new Set((existingTarget || []).map(b => String(b.buyer_email || '').trim().toLowerCase()).filter(Boolean));

  const pastMap = new Map();
  const incompleteMap = new Map();

  if (audience === 'past_buyers' || audience === 'both') {
    let pastQ = supabase
      .from('purchases')
      .select('buyer_email, buyer_name, event_id, created_at')
      .eq('status', 'completed')
      .neq('event_id', eventId)
      .neq('added_by', 'onspot_physical')
      .order('created_at', { ascending: false })
      .limit(2000);
    if (sourceEventId) pastQ = pastQ.eq('event_id', sourceEventId);
    const { data: pastRows, error: pErr } = await pastQ;
    if (pErr) throw pErr;
    for (const r of pastRows || []) {
      const email = String(r.buyer_email || '').trim().toLowerCase();
      if (!email || alreadyBooked.has(email) || pastMap.has(email)) continue;
      pastMap.set(email, { email, name: r.buyer_name || 'Guest', kind: 'past_buyer' });
    }
  }

  if (audience === 'incomplete' || audience === 'both') {
    let incQ = supabase
      .from('purchases')
      .select('id, event_id, buyer_email, buyer_name, transfer_ref, access_token, total_amount, status, recovery_reminded_at, events(name, venue)')
      .in('status', ['awaiting_transfer', 'expired', 'whatsapp_pending', 'correction_requested'])
      .eq('event_id', eventId)
      .order('created_at', { ascending: false })
      .limit(1000);
    if (!includeReminded) incQ = incQ.is('recovery_reminded_at', null);
    const { data: incRows, error: iErr } = await incQ;
    if (iErr) throw iErr;
    for (const r of incRows || []) {
      const email = String(r.buyer_email || '').trim().toLowerCase();
      if (!email || alreadyBooked.has(email) || incompleteMap.has(email)) continue;
      incompleteMap.set(email, {
        email,
        name: r.buyer_name || 'Guest',
        kind: 'incomplete',
        purchase: r,
      });
    }
  }

  // Merge without sending duplicate emails to the same address (incomplete takes priority for resume link)
  const merged = new Map();
  for (const [email, item] of pastMap) merged.set(email, item);
  for (const [email, item] of incompleteMap) merged.set(email, item);

  return { ev, pastCount: pastMap.size, incompleteCount: incompleteMap.size, recipients: [...merged.values()] };
}

// GET /admin/campaigns/preview — preview recipient counts for Promotional & Recovery Mails
router.get('/campaigns/preview', requireAdmin, async (req, res) => {
  try {
    const eventId = String(req.query.eventId || '').trim();
    if (!eventId) return res.status(400).json({ error: 'Select a target event' });
    const audience = ['past_buyers', 'incomplete', 'both'].includes(req.query.audience) ? req.query.audience : 'past_buyers';
    const sourceEventId = String(req.query.sourceEventId || '').trim();
    const includeReminded = req.query.includeReminded !== 'false';
    const { pastCount, incompleteCount, recipients } = await buildCampaignAudience({ eventId, audience, sourceEventId, includeReminded });
    res.json({
      pastCount,
      incompleteCount,
      totalUnique: recipients.length,
      sample: recipients.slice(0, 12).map(r => ({ email: r.email, name: r.name, kind: r.kind })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/campaigns/send — send promotional or incomplete-order recovery campaign
router.post('/campaigns/send', requireAdmin, async (req, res) => {
  try {
    const { eventId, audience = 'past_buyers', sourceEventId = '', includeReminded = true, customSubject = '', customMessage = '', promoCode = '' } = req.body || {};
    if (!eventId) return res.status(400).json({ error: 'Select a target event' });
    const { ev, recipients } = await buildCampaignAudience({ eventId, audience, sourceEventId, includeReminded });
    if (!recipients.length) return res.json({ ok: true, sent: 0, failed: 0, totalUnique: 0 });

    const clientBase = (process.env.CLIENT_URL || 'https://www.faisalabadtimes.co').replace(/\/$/, '');
    const slug = String(ev.name || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || ev.id;
    const cleanPromo = String(promoCode || '').trim().toUpperCase();
    const eventUrl = `${clientBase}/events/${slug}${cleanPromo ? `?promo=${encodeURIComponent(cleanPromo)}` : ''}`;
    const visiblePrices = (ev.seat_categories || []).filter(c => !c.is_hidden).map(c => Number(c.price)).filter(Number.isFinite);
    const startingPrice = visiblePrices.length ? Math.min(...visiblePrices) : null;

    let sent = 0, failed = 0;
    for (const r of recipients) {
      try {
        if (r.kind === 'incomplete' && r.purchase) {
          const p = r.purchase;
          const resumeUrl = p.access_token
            ? `${clientBase}/events/${slug}${cleanPromo ? `?promo=${encodeURIComponent(cleanPromo)}` : ''}#order=${p.id}&token=${p.access_token}`
            : eventUrl;
          await sendIncompleteOrderEmail({
            buyerEmail: r.email,
            buyerName: r.name,
            eventName: ev.name,
            eventVenue: ev.venue || '',
            orderRef: p.transfer_ref || p.id.slice(-8).toUpperCase(),
            totalAmount: p.total_amount,
            resumeUrl,
            customSubject,
            customMessage,
            promoCode: cleanPromo,
          });
          await supabase.from('purchases').update({ recovery_reminded_at: new Date().toISOString() }).eq('id', p.id);
        } else {
          await sendEventPromoEmail({
            buyerEmail: r.email,
            buyerName: r.name,
            eventName: ev.name,
            eventDate: ev.date,
            eventVenue: ev.venue,
            startingPrice,
            eventUrl,
            customSubject,
            customMessage,
            promoCode: cleanPromo,
          });
        }
        sent++;
      } catch {
        failed++;
      }
    }

    supabase.from('ft_activity').insert({
      actor: req.adminAccount || req.role || 'admin',
      action: 'campaign_sent',
      target_type: 'event',
      target_id: eventId,
      details: { audience, sent, failed, totalUnique: recipients.length, promoCode: cleanPromo || null },
    }).then(() => {}).catch(() => {});

    res.json({ ok: true, sent, failed, totalUnique: recipients.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/maintenance/cleanup — prune old analytics/scan/expired rows & reclaim free-tier DB space
router.post('/maintenance/cleanup', requireAdmin, async (_req, res) => {
  try {
    const { maintenance } = require('../services/reminderScheduler');
    const expired = await maintenance();
    res.json({ ok: true, expired });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/storage-health — lightweight free-tier row counts
router.get('/storage-health', requireAdmin, async (_req, res) => {
  try {
    const cutoff30 = new Date(Date.now() - 30 * 86400000).toISOString();
    const [p, t, f, a, oldProofs] = await Promise.all([
      supabase.from('purchases').select('id', { count: 'exact', head: true }),
      supabase.from('tickets').select('id', { count: 'exact', head: true }),
      supabase.from('ft_event_funnel').select('event_id', { count: 'exact', head: true }),
      supabase.from('ft_activity').select('id', { count: 'exact', head: true }),
      supabase.from('purchases').select('id', { count: 'exact', head: true }).in('status', ['completed', 'rejected']).not('proof_storage_path', 'is', null).lt('proof_submitted_at', cutoff30),
    ]);
    res.json({
      purchases: p.count || 0,
      tickets: t.count || 0,
      funnelRows: f.count || 0,
      activityRows: a.count || 0,
      purgeableProofs: oldProofs.count || 0,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/maintenance/purge-proofs — purge old payment proof screenshots (>30 days) from Storage
router.post('/maintenance/purge-proofs', requireAdmin, async (_req, res) => {
  try {
    const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
    const { data, error } = await supabase
      .from('purchases')
      .select('id, proof_storage_path, events(date, end_time)')
      .in('status', ['completed', 'rejected'])
      .not('proof_storage_path', 'is', null)
      .lt('proof_submitted_at', cutoff)
      .limit(200);
    if (error) throw error;
    const bucket = supabase.storage.from('payment-proofs');
    const now = Date.now();
    let purged = 0;
    for (const row of data || []) {
      const evEnd = Date.parse(row.events?.end_time || row.events?.date);
      // Keep every payment screenshot available through the event day; only delete after event day passes.
      if (!row.proof_storage_path?.startsWith('proofs/') || !Number.isFinite(evEnd) || (evEnd + 86400000 > now)) continue;
      await bucket.remove([row.proof_storage_path]).catch(() => {});
      await supabase.from('purchases').update({ proof_storage_path: null, proof_removed_at: new Date(now).toISOString() }).eq('id', row.id);
      purged++;
    }
    res.json({ ok: true, purged });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/blocklist — list blocked buyers
router.get('/blocklist', requireAdmin, async (_req, res) => {
  try {
    const { data, error } = await supabase.from('ft_blocklist').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /admin/blocklist/:id — unblock buyer
router.delete('/blocklist/:id', requireAdmin, async (req, res) => {
  try {
    const { error } = await supabase.from('ft_blocklist').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/events/:id/snapshot — 1-click full event JSON backup before archiving/pruning
router.get('/events/:id/snapshot', requireAdmin, async (req, res) => {
  try {
    const [{ data: event, error: evErr }, { data: purchases }, { data: tickets }, { data: collections }] = await Promise.all([
      supabase.from('events').select('*, seat_categories(*)').eq('id', req.params.id).single(),
      supabase.from('purchases').select('id, buyer_name, buyer_email, buyer_phone, quantity, total_amount, status, transfer_ref, transaction_ref, added_by, utm_source, created_at').eq('event_id', req.params.id),
      supabase.from('tickets').select('id, purchase_id, seat_number, buyer_name, scanned, scanned_at, voided, refund_status, refund_ref').eq('event_id', req.params.id),
      supabase.from('ft_collections').select('*').eq('event_id', req.params.id),
    ]);
    if (evErr || !event) return res.status(404).json({ error: 'Event not found' });
    res.setHeader('Content-Disposition', `attachment; filename="FT-snapshot-${event.slug || event.id}.json"`);
    res.json({ exportedAt: new Date().toISOString(), event, purchases: purchases || [], tickets: tickets || [], collections: collections || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/blocklist — block repeat fake proof submitter by email or phone
router.post('/blocklist', requireAdmin, async (req, res) => {
  try {
    const raw = String(req.body?.identifier || '').trim().toLowerCase();
    const clean = raw.includes('@') ? raw : raw.replace(/\D/g, '').slice(-10);
    if (!clean || clean.length < 5) return res.status(400).json({ error: 'Valid email or phone required' });
    const reason = String(req.body?.reason || 'Repeated invalid payment proof').trim().slice(0, 200);
    const { error } = await supabase.from('ft_blocklist').upsert({
      identifier: clean,
      reason,
      blocked_by: req.adminAccount || req.role || 'admin',
    }, { onConflict: 'identifier' });
    if (error) throw error;
    res.status(201).json({ ok: true, identifier: clean });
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
    const minQuantity = req.body?.minQuantity ? Math.max(1, Number(req.body.minQuantity)) : 1;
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
        min_quantity:   minQuantity,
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
        console.warn(`Waitlist notify failed for entry ${w.id}:`, mailErr.message);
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
    const allowScanned = Boolean(req.body?.allowScanned || req.body?.isTrial);
    const { data: ticket, error: fetchErr } = await supabase
      .from('tickets')
      .select('id, voided, scanned, buyer_name, seat_number, purchase_id, seat_category_id')
      .eq('id', req.params.id)
      .single();

    if (fetchErr || !ticket) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    if (ticket.scanned && !allowScanned) {
      return res.status(400).json({
        error: `Cannot void ticket ${ticket.seat_number} — it has already been scanned at the entry gate.`
      });
    }

    if (ticket.voided) {
      return res.status(400).json({ error: `Ticket ${ticket.seat_number} is already voided.` });
    }

    let q = supabase
      .from('tickets')
      .update({
        voided:        true,
        voided_at:     new Date().toISOString(),
        voided_by:     req.adminAccount || 'admin',
        seat_released: releaseSeat,
      })
      .eq('id', ticket.id)
      .eq('voided', false);
    if (!allowScanned) q = q.eq('scanned', false);
    const { data: changed, error: updateErr } = await q.select('id');
    if (updateErr) throw updateErr;
    if (!changed?.length) return res.status(409).json({error:'Ticket already scanned or voided.'});

    if (ticket.scanned && allowScanned) {
      supabase.from('ft_activity').insert({
        actor: req.adminAccount || req.role || 'admin',
        action: 'ticket_trial_voided',
        target_type: 'ticket',
        target_id: ticket.id,
        details: { seatNumber: ticket.seat_number, releaseSeat, wasScanned: true },
      }).then(() => {}).catch(() => {});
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

    for (const pass of passes) pass.eventId = eventId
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
// GET /admin/tickets/scanned-report?eventId=... — combined scan report across ALL devices (admin + scanner)
router.get('/tickets/scanned-report', async (req, res) => {
  try {
    const eventId=req.eventScope || req.query.eventId;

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

    const scans=req.role==='scanner' ? combined.map(r=>({...r,buyerName:'',assignedTo:''})) : combined;
    res.json({ total: scans.length, scans });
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
const webPush=require('../services/webPush');
router.get('/alerts',requireAdmin,async(req,res)=>{
  const {data}=await supabase.from('admin_sessions').select('push_subscription').eq('session_id',req.sessionId).maybeSingle();
  res.json({key:webPush.publicKey(),enabled:!!data?.push_subscription});
});
router.put('/alerts',requireAdmin,async(req,res)=>{
  const sub=req.body?.subscription;
  if(sub!==null && (!webPush.publicKey()||!webPush.valid(sub))) return res.status(400).json({error:'Unsupported push subscription'});
  const {error}=await supabase.from('admin_sessions').update({push_subscription:sub}).eq('session_id',req.sessionId);
  res.status(error?500:200).json({ok:!error});
});

router.get('/sessions', requireAdmin, async (req,res) => {
  const {data,error} = await supabase.from('admin_sessions').select('session_id,admin_account,role,created_at,expires_at')
    .eq('revoked',false).gte('expires_at',new Date().toISOString()).order('created_at',{ascending:false});
  if (error) return res.status(503).json({error:'Session list unavailable'});
  res.set('Cache-Control','no-store').json(data.map(({session_id,admin_account,role,created_at,expires_at})=>
    ({session_id,admin_account,role,created_at,expires_at,current:session_id===req.sessionId})));
});

router.patch('/sessions/:id/revoke', requireAdmin, async (req,res) => {
  const query = supabase.from('admin_sessions').update({revoked:true}).eq('revoked',false);
  const {error} = await (req.params.id==='others' ? query.neq('session_id',req.sessionId) : query.eq('session_id',req.params.id));
  if (error) return res.status(503).json({error:'Could not revoke session'});
  res.json({success:true});
});

router.get('/keys', requireAdmin, async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from('admin_access_keys')
      .select('id, label, role, event_id, key_prefix, never_expires, is_active, created_by, last_used_at, created_at')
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

    const eventId=role==='scanner'?req.body.eventId:null;
    if(role==='scanner'){
      if(!eventId) return res.status(400).json({error:'Choose the scanner event.'});
      const {data:event}=await supabase.from('events').select('id').eq('id',eventId).maybeSingle();
      if(!event) return res.status(400).json({error:'Invalid event.'});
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
        event_id:eventId,
        key_hash:      keyHash,
        key_prefix:    keyPrefix,
        never_expires: isPersistent,
        is_active:     true,
        created_by:    req.adminAccount || 'admin',
      })
      .select('id, label, role, event_id, key_prefix, never_expires, is_active, created_by, last_used_at, created_at')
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
      .update({ is_active: false, revoked_by:req.adminAccount })
      .eq('id', keyRow.id);
    if (uErr) throw uErr;

    const {error:sessionError} = await supabase.from('admin_sessions').update({revoked:true}).eq('key_id',req.params.id);
    if (sessionError) throw sessionError;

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
    const [printsRes, voidTicketsRes, voidPhysRes, keysRes, reviewsRes, activityRes] = await Promise.all([
      supabase.from('physical_batch_print_logs').select('*').order('printed_at', { ascending: false }).limit(80),
      supabase.from('tickets').select('id, seat_number, buyer_name, voided_by, voided_at, seat_released, events(name)').eq('voided', true).order('voided_at', { ascending: false }).limit(80),
      supabase.from('physical_tickets').select('id, serial_code, voided_by, voided_at, events(name)').eq('status', 'void').order('voided_at', { ascending: false }).limit(80),
      supabase.from('admin_access_keys').select('id, label, role, is_active, never_expires, created_by, created_at').order('created_at', { ascending: false }).limit(50),
      supabase.from('purchases').select('id, buyer_name, status, reviewed_by, reviewed_at, total_amount, events(name)').order('created_at', { ascending: false }).limit(120),
      supabase.from('ft_activity').select('*').order('timestamp',{ascending:false}).limit(200),
    ]);

    const logs = [...(activityRes.data || [])];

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
      action:    `Created ${k.role} key "${k.label}"`,
      detail:    k.never_expires ? 'Trusted device (30 days)' : (k.role === 'scanner' ? '1-hour timer' : '12-hour session'),
      timestamp: k.created_at,
    }));

    (reviewsRes.data || []).filter(r => r.reviewed_at && !logs.some(l=>l.action?.includes(r.id))).forEach(r => logs.push({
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
