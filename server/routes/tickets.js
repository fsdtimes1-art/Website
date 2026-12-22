const express  = require('express');
const router   = express.Router();
const supabase = require('../lib/supabase');
const { adminAuth, requireAdminOrScanner } = require('../lib/auth');
const { verifyPassSignature } = require('../services/passService');

// GET /api/tickets/purchase/:purchaseId — requires private access token or Stripe session_id
router.get('/purchase/:purchaseId', async (req, res) => {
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

    const tokenOk = Boolean(token && purchase.access_token && token === purchase.access_token);
    const stripeOk = Boolean(sessionId && purchase.stripe_session_id && sessionId === purchase.stripe_session_id);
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
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/tickets/verify/:qrCode — scan ticket at entry gate (authenticated scanner or admin only)
router.post('/verify/:qrCode', adminAuth, requireAdminOrScanner, async (req, res) => {
  try {
    const qrCode = req.params.qrCode.trim();
    const expectedEventId = (req.body?.eventId || req.query?.eventId || '').trim() || null;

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
          return res.json({
            valid:      true,
            ticketType: 'event_pass',
            message:    `${parsed.cat || 'Event Pass'} verified${parsed.org ? ` — ${parsed.org}` : ''}`,
            ticket: {
              buyerName: parsed.name || 'Pass Holder',
              seat:      parsed.id || 'PASS',
              category:  `${parsed.cat || 'Pass'}${parsed.org ? ` (${parsed.org})` : ''}${parsed.role ? ` · ${parsed.role}` : ''}`,
              event:     parsed.event || 'Faisalabad Times Event',
              batchTag:  'event_pass',
            },
          });
        }
      } catch {
        // Not valid JSON — fall through to DB lookup
      }
    }

    let { data, error } = await supabase
      .rpc('admin_verify_ticket_by_qr', {
        p_qr:                qrCode,
        p_expected_event_id: expectedEventId || null,
      });

    // Fallback if older 1-arg RPC is still deployed on Supabase
    if (error && /function.*admin_verify_ticket_by_qr|Could not choose the best candidate/i.test(error.message || '')) {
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