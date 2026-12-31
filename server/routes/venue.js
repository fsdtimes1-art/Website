const express = require('express');
const crypto  = require('crypto');
const router  = express.Router();
const supabase = require('../lib/supabase');
const { adminAuth, requireAdmin } = require('../lib/auth');

function sha256(val) {
  return crypto.createHash('sha256').update(String(val || '')).digest('hex');
}

// POST /api/admin/venue/exchange — called by the local venue-gate laptop hub
// Authenticated by the hub's 64-char secret (hashed to match ft_venue_runs.fingerprint_hash)
router.post('/exchange', async (req, res) => {
  try {
    const auth = String(req.headers.authorization || '');
    const m = auth.match(/^Bearer\s+([^\s]+)$/i);
    if (!m || !m[1]) {
      return res.status(401).json({ error: 'Hub authorization required' });
    }
    const { action, ...args } = req.body || {};
    if (!['read', 'stage', 'finish'].includes(action)) {
      return res.status(400).json({ error: 'Invalid venue exchange action' });
    }

    const { data, error } = await supabase.rpc('ft_venue_exchange', {
      p_secret_hash: sha256(m[1]),
      p_action:      action,
      p_args:        args,
    });

    if (error) {
      const msg = error.message || 'Venue exchange failed';
      const status = /unauthorized|inactive/i.test(msg) ? 403 : 409;
      return res.status(status).json({ error: msg });
    }

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin-only routes below
router.use(adminAuth, requireAdmin);

// GET /api/admin/venue/events — event-wise handover status, counts, and category breakdown
router.get('/events', async (_req, res) => {
  try {
    const [evRes, catRes, tRes, ptRes, passRes, runsRes] = await Promise.all([
      supabase.from('events').select('id, name, date, end_time, venue, is_active, dynamic_qr, offline_wallet, venue_state, venue_run, venue_started_at, venue_synced_at, venue_started_by').order('date', { ascending: false }),
      supabase.from('seat_categories').select('id, event_id, name, price, total_seats, sold_seats'),
      supabase.from('tickets').select('id, event_id, seat_category_id, scanned, voided, dynamic_qr, wallet_digest'),
      supabase.from('physical_tickets').select('id, event_id, seat_category_id, status, scanned'),
      supabase.from('purchases').select('id, event_id, venue_pass_digest').eq('status', 'event_pass'),
      supabase.from('ft_venue_runs').select('*').order('started_at', { ascending: false }).limit(50),
    ]);

    if (evRes.error) throw evRes.error;

    const events = evRes.data || [];
    const cats   = catRes.data || [];
    const tix    = (tRes.data || []).filter(t => !t.voided);
    const phys   = (ptRes.data || []).filter(p => p.status === 'active');
    const passes = (passRes.data || []).filter(p => p.venue_pass_digest);
    const runs   = runsRes.data || [];

    const result = events.map((ev) => {
      const evCats   = cats.filter(c => c.event_id === ev.id);
      const evTix    = tix.filter(t => t.event_id === ev.id);
      const evPhys   = phys.filter(p => p.event_id === ev.id);
      const evPasses = passes.filter(p => p.event_id === ev.id);
      const evRuns   = runs.filter(r => r.event_id === ev.id);

      const categoryBreakdown = evCats.map((c) => {
        const cTix  = evTix.filter(t => t.seat_category_id === c.id);
        const cPhys = evPhys.filter(p => p.seat_category_id === c.id);
        const total = cTix.length + cPhys.length;
        const scanned = cTix.filter(t => t.scanned).length + cPhys.filter(p => p.scanned).length;
        return {
          id: c.id,
          name: c.name,
          total,
          scanned,
          remaining: Math.max(0, total - scanned),
        };
      });

      const unregisteredLive = evTix.filter(t => t.dynamic_qr && !t.wallet_digest).length;
      const totalScannable = evTix.length + evPhys.length + evPasses.length;
      const totalScanned   = evTix.filter(t => t.scanned).length + evPhys.filter(p => p.scanned).length;

      return {
        ...ev,
        counts: {
          electronicTotal:   evTix.length,
          electronicScanned: evTix.filter(t => t.scanned).length,
          physicalTotal:     evPhys.length,
          physicalScanned:   evPhys.filter(p => p.scanned).length,
          staffPasses:       evPasses.length,
          unregisteredLive,
          totalScannable,
          totalScanned,
          remaining:         Math.max(0, (evTix.length + evPhys.length) - totalScanned),
        },
        categories: categoryBreakdown,
        runs: evRuns.slice(0, 5),
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Venue events error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/venue/start — start offline handover for an event
router.post('/start', async (req, res) => {
  try {
    const { eventId, fingerprint } = req.body || {};
    if (!eventId || !fingerprint) {
      return res.status(400).json({ error: 'eventId and hub fingerprint are required' });
    }

    const { data, error } = await supabase.rpc('ft_venue_start', {
      p_event_id:    eventId,
      p_fingerprint: String(fingerprint).trim().toLowerCase(),
      p_started_by:  req.adminAccount || 'admin',
    });

    if (error) {
      return res.status(409).json({ error: error.message });
    }

    res.json(data);
  } catch (err) {
    console.error('Venue start error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/venue/report/:eventId — event-wise gate attendance & roster export
router.get('/report/:eventId', async (req, res) => {
  try {
    const { eventId } = req.params;
    const { data: ev, error: evErr } = await supabase
      .from('events')
      .select('id, name, date, venue, venue_state, venue_run, venue_started_at, venue_synced_at')
      .eq('id', eventId)
      .single();
    if (evErr || !ev) return res.status(404).json({ error: 'Event not found' });

    const [tRes, ptRes, runsRes] = await Promise.all([
      supabase.from('tickets').select('id, seat_number, buyer_name, scanned, scanned_at, voided, seat_categories(name)').eq('event_id', eventId).eq('voided', false),
      supabase.from('physical_tickets').select('id, serial_code, status, scanned, scanned_at, assigned_to, seat_categories(name)').eq('event_id', eventId).eq('status', 'active'),
      supabase.from('ft_venue_runs').select('*').eq('event_id', eventId).order('started_at', { ascending: false }).limit(10),
    ]);

    const rows = [
      ...(tRes.data || []).map(t => ({
        event:    ev.name,
        type:     'Electronic',
        category: t.seat_categories?.name || 'General',
        label:    t.seat_number || '—',
        holder:   t.buyer_name || 'Guest',
        scanned:  Boolean(t.scanned),
        scannedAt: t.scanned_at || null,
      })),
      ...(ptRes.data || []).map(p => ({
        event:    ev.name,
        type:     'Physical',
        category: p.seat_categories?.name || 'General',
        label:    p.serial_code || '—',
        holder:   p.assigned_to || 'Physical Holder',
        scanned:  Boolean(p.scanned),
        scannedAt: p.scanned_at || null,
      })),
    ];

    res.json({
      event: ev,
      runs: runsRes.data || [],
      total: rows.length,
      admitted: rows.filter(r => r.scanned).length,
      rows,
    });
  } catch (err) {
    console.error('Venue report error:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
