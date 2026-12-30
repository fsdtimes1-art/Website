const express  = require('express');
const crypto   = require('crypto');
const router   = express.Router();
const supabase = require('../lib/supabase');
const { adminAuth, requireAdminOrScanner } = require('../lib/auth');
const { createRateLimiter } = require('../lib/rateLimit');
const { verifyPassSignature } = require('../services/passService');

const lookupLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 30, message: 'Too many requests. Please try again later.' });
const safeEq = (a, b) => Boolean(a && b && crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest()));

// GET /api/tickets/purchase/:purchaseId — requires private access token or Stripe session_id
router.get('/purchase/:purchaseId', lookupLimiter, async (req, res) => {
  try {
    const token = String(req.query.token || '').trim();
    const sessionId = String(req.query.sessionId || '').trim();

    const { data: purchase, error: pErr } = await supabase
      .from('purchases')
      .select('id, status, access_token, stripe_session_id')
      .eq('id', req.params.purchaseId)
      .single();

    if (pErr || !purchase) {
      return res.status(404).json({ error: 'Purchase not found' });
    }

    const tokenOk = safeEq(token, purchase.access_token);
    const stripeOk = safeEq(sessionId, purchase.stripe_session_id);
    if (!tokenOk && !stripeOk) {
      return res.status(403).json({ error: 'Private order token required' });
    }

    const { data, error } = await supabase
      .from('tickets')
      .select(`
        *,
        events (name, date, venue),
        seat_categories (name, price)
      `)
      .eq('purchase_id', req.params.purchaseId);

    if (error) throw error;
    res.set('Cache-Control','private, no-store');
    res.json(data.filter(t=>!t.ft_suspended).map(({live_qr_hash,live_qr_expires_at,qr_code,...ticket})=>
      ticket.dynamic_qr?ticket:{...ticket,qr_code}));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/tickets/gate-count — lightweight admitted count + per-category breakdown
router.get('/gate-count', adminAuth, requireAdminOrScanner, async (req, res) => {
  try {
    const eventId = req.eventScope || String(req.query.eventId || '').trim() || null;
    let tQ = supabase.from('tickets').select('id', { count: 'exact', head: true }).eq('scanned', true).eq('voided', false);
    let pQ = supabase.from('physical_tickets').select('id', { count: 'exact', head: true }).eq('scanned', true).eq('status', 'active');
    if (eventId) {
      tQ = tQ.eq('event_id', eventId);
      pQ = pQ.eq('event_id', eventId);
    }
    const [tRes, pRes] = await Promise.all([tQ, pQ]);
    let byCategory = [];
    if (eventId) {
      const [{ data: cats }, { data: scannedRows }] = await Promise.all([
        supabase.from('seat_categories').select('id, name, total_seats, sold_seats').eq('event_id', eventId),
        supabase.from('tickets').select('seat_category_id').eq('event_id', eventId).eq('scanned', true).eq('voided', false),
      ]);
      const counts = new Map();
      for (const r of scannedRows || []) counts.set(r.seat_category_id, (counts.get(r.seat_category_id) || 0) + 1);
      byCategory = (cats || []).map(c => ({
        name: c.name,
        entered: counts.get(c.id) || 0,
        total: Number(c.sold_seats || c.total_seats || 0),
      }));
    }
    res.json({ totalScanned: (tRes.count || 0) + (pRes.count || 0), byCategory });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/tickets/gate-search — backup gate check-in search by name, phone, or seat/serial
router.get('/gate-search', adminAuth, requireAdminOrScanner, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const eventId = req.eventScope || String(req.query.eventId || '').trim() || null;
    if (q.length < 2) return res.json({ tickets: [] });

    let tQ = supabase
      .from('tickets')
      .select('id, event_id, seat_number, buyer_name, buyer_phone, qr_code, scanned, voided, dynamic_qr, seat_categories(name), events(name)')
      .eq('voided', false)
      .limit(250);
    if (eventId) tQ = tQ.eq('event_id', eventId);

    const { data, error } = await tQ;
    if (error) throw error;

    const matches = (data || [])
      .filter(t =>
        String(t.buyer_name || '').toLowerCase().includes(q) ||
        String(t.buyer_phone || '').toLowerCase().includes(q) ||
        String(t.seat_number || '').toLowerCase().includes(q)
      )
      .slice(0, 10)
      .map(t => ({
        id: t.id,
        seat: t.seat_number,
        buyerName: t.buyer_name,
        buyerPhone: t.buyer_phone,
        category: t.seat_categories?.name || 'General',
        event: t.events?.name || '',
        scanned: Boolean(t.scanned),
        qrCode: t.dynamic_qr ? null : t.qr_code,
        dynamicQr: Boolean(t.dynamic_qr),
      }));

    res.json({ tickets: matches });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/tickets/verify/:qrCode — scan ticket at entry gate (authenticated scanner or admin only)
router.post(['/verify/:qrCode','/verify'], adminAuth, requireAdminOrScanner, async (req, res) => {
  try {
    let qrCode = String(req.params.qrCode || req.body?.qrCode || '').trim();
    const requested = (req.body?.eventId || req.query?.eventId || '').trim() || null;

    if(req.eventScope && requested && requested!==req.eventScope) return res.status(403).json({valid:false,error:'Scanner assigned to a different event.'});
    const expectedEventId=req.eventScope||requested;
    if (!qrCode) {
      return res.status(400).json({ valid: false, message: '❌ No QR code provided' });
    }

    // Check if this is a signed Event Pass (FT_PASS JSON)
    if (qrCode.startsWith('{')) {
      try {
        const parsed = JSON.parse(qrCode);
        if (parsed && parsed.t === 'FT_PASS') {
          if (!verifyPassSignature(parsed)) {
            return res.json({
              valid:      false,
              ticketType: 'event_pass',
              message:    '❌ Forged or invalid Event Pass signature',
            });
          }
          if (expectedEventId && parsed.eid && parsed.eid!==expectedEventId)
            return res.json({valid:false,wrongEvent:true,ticketType:'event_pass',message:'Wrong event'});
          if (expectedEventId && !parsed.eid) {
            const {data:events,error} = await supabase.from('events').select('id').eq('name',parsed.event || '');
            if (error || events?.length!==1 || events[0].id!==expectedEventId)
              return res.json({valid:false,wrongEvent:true,ticketType:'event_pass',message:'Pass event does not match the selected event.'});
          }
          const passEventId = expectedEventId || parsed.eid || null;
          const passKey = String(parsed.id || '').trim();
          const passPayload = {
            buyerName: parsed.name || 'Pass Holder',
            seat:      passKey || 'PASS',
            category:  `${parsed.cat || 'Pass'}${parsed.org ? ` (${parsed.org})` : ''}${parsed.role ? ` · ${parsed.role}` : ''}`,
            event:     parsed.event || 'Faisalabad Times Event',
            batchTag:  'event_pass',
          };
          if (passKey) {
            try {
              let scanQ = supabase.from('ft_pass_scans').select('id, scanned_at').eq('pass_id', passKey);
              scanQ = passEventId ? scanQ.eq('event_id', passEventId) : scanQ.is('event_id', null);
              const { data: prevScan } = await scanQ.order('scanned_at', { ascending: true }).limit(1).maybeSingle();
              if (prevScan && !parsed.reentry) {
                const when = new Date(prevScan.scanned_at).toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit' });
                return res.json({
                  valid: false,
                  alreadyScanned: true,
                  ticketType: 'event_pass',
                  message: `Event Pass already scanned at ${when}`,
                  ticket: passPayload,
                });
              }
              await supabase.from('ft_pass_scans').insert({
                pass_id: passKey,
                event_id: passEventId,
                pass_name: parsed.name || null,
                category: parsed.cat || 'Event Pass',
                org: parsed.org || null,
                role: parsed.role || null,
                reentry_allowed: Boolean(parsed.reentry),
                scanned_by: req.adminAccount || req.role || 'gate',
              });
            } catch {
              // Do not fail gate verification if scan-log table is not yet migrated
            }
          }
          return res.json({
            valid:      true,
            ticketType: 'event_pass',
            message:    `${parsed.cat || 'Event Pass'} verified${parsed.org ? ` — ${parsed.org}` : ''}`,
            ticket:     passPayload,
          });
        }
      } catch {
        // Not valid JSON — fall through to DB lookup
      }
    }

    if (req.body?.manual === true && /^PT-/i.test(qrCode)) {
      if (!expectedEventId) return res.json({valid:false,message:'Select the event before manual serial entry.'});
      const {data:row,error:lookupError} = await supabase.from('physical_tickets').select('qr_token')
        .eq('event_id',expectedEventId).eq('serial_code',qrCode.toUpperCase()).maybeSingle();
      if (lookupError || !row) return res.json({valid:false,message:'No unique matching serial in this event.'});
      qrCode=row.qr_token;
    }
    let { data, error } = await supabase
      .rpc('admin_verify_ticket_by_qr', {
        p_qr:                qrCode,
        p_expected_event_id: expectedEventId || null,
      });

    // Fallback if older 1-arg RPC is still deployed on Supabase
    if (!expectedEventId && error && /function.*admin_verify_ticket_by_qr|Could not choose the best candidate/i.test(error.message || '')) {
      const fallback = await supabase.rpc('admin_verify_ticket_by_qr', { p_qr: qrCode });
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      console.error('Verify ticket RPC error:', error);
      return res.status(500).json({ error: error.message });
    }

    // The RPC returns a JSONB object matching the frontend result shape:
    // { valid: bool, message: string, alreadyScanned?: bool, ticket?: {...} }
    return res.json(data);
  } catch (err) {
    console.error('Verify ticket error:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;