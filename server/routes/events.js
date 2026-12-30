const express  = require('express');
const router   = express.Router();
const supabase = require('../lib/supabase');
const { createRateLimiter } = require('../lib/rateLimit');

const waitlistLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 10, message: 'Too many waitlist requests. Please try again later.' });
const trackLimiter    = createRateLimiter({ windowMs: 60 * 1000, max: 60, message: 'Rate limit exceeded' });

function slugifyEventName(name) {
  return String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isCategoryUnlocked(c, unlock) {
  if (!c?.is_hidden) return true;
  const u = String(unlock || '').trim().toLowerCase();
  if (!u || u.length < 4) return false;
  const code = String(c.unlock_code || '').trim().toLowerCase();
  const id = String(c.id || '').toLowerCase();
  return (code && code === u) || id === u || id.startsWith(u);
}

function sanitizePublicEvent(ev, unlock = '') {
  if (!ev) return ev;
  const configured = Boolean(
    ev.direct_transfer_enabled &&
    String(ev.direct_transfer_method || '').trim() &&
    String(ev.direct_transfer_account_title || '').trim() &&
    String(ev.direct_transfer_account_number || '').trim()
  );
  const sortedCats = Array.isArray(ev.seat_categories)
    ? [...ev.seat_categories].filter(c => isCategoryUnlocked(c, unlock)).sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
    : ev.seat_categories;
  return {
    ...ev, links:require('../services/eventLinks')(ev),
    slug:                           ev.slug || slugifyEventName(ev.name) || ev.id,
    seat_categories: sortedCats?.map(c=>({ ...c, unlock_code: undefined, early_offer:require('../services/pricing').offer(c,ev) })),
    whatsapp_enabled:               ev.whatsapp_enabled !== false,
    direct_transfer_enabled:        configured,
    direct_transfer_method:         configured ? ev.direct_transfer_method : null,
    direct_transfer_account_title:  null,
    direct_transfer_account_number: null,
    direct_transfer_instructions:   null,
  };
}

// GET /api/events — all active events with their seat categories
router.get('/', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('events')
      .select(`
        *,
        seat_categories (*)
      `)
      .eq('is_active', true)
      .order('date', { ascending: true });

    if (error) throw error;
    res.json((data || []).map(sanitizePublicEvent));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/events/:id — single active event by UUID or slug with seat categories
router.get('/:id', async (req, res) => {
  try {
    const param = String(req.params.id || '').trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(param);

    if (isUuid) {
      const { data, error } = await supabase
        .from('events')
        .select(`
          *,
          seat_categories (*)
        `)
        .eq('id', param)
        .eq('is_active', true)
        .single();

      if (error || !data) return res.status(404).json({ error: 'Event not found' });
      return res.json(sanitizePublicEvent(data, req.query.unlock));
    }

    const { data: allActive, error } = await supabase
      .from('events')
      .select(`
        *,
        seat_categories (*)
      `)
      .eq('is_active', true)
      .order('date', { ascending: true });

    if (error) throw error;
    const normParam = slugifyEventName(param);
    const matched = (allActive || []).find(
      (ev) => ev.id === param || ev.slug === param || slugifyEventName(ev.name) === normParam
    );
    if (!matched) return res.status(404).json({ error: 'Event not found' });

    res.json(sanitizePublicEvent(matched, req.query.unlock));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/events/:id/waitlist — join sold-out waitlist for a category
router.post('/:id/waitlist', waitlistLimiter, async (req, res) => {
  try {
    const { categoryId, name, email, phone = '' } = req.body || {};
    const cleanName  = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (!categoryId || !cleanName || !cleanEmail || !/\S+@\S+\.\S+/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Category, full name, and valid email are required' });
    }

    const { data: cat, error: catErr } = await supabase
      .from('seat_categories')
      .select('id, event_id, name')
      .eq('id', categoryId)
      .eq('event_id', req.params.id)
      .single();

    if (catErr || !cat) {
      return res.status(404).json({ error: 'Event category not found' });
    }

    const { data: entry, error } = await supabase
      .from('event_waitlist')
      .insert({
        event_id:    req.params.id,
        category_id: categoryId,
        name:        cleanName,
        email:       cleanEmail,
        phone:       String(phone || '').trim(),
        notified:    false,
      })
      .select()
      .single();

    if (error) throw error;
    res.status(201).json({ ok: true, id: entry.id, message: `Added to waitlist for ${cat.name}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/events/:id/track — lightweight privacy-safe Shopify-style funnel counter
router.post('/:id/track', trackLimiter, async (req, res) => {
  try {
    const step = String(req.body?.step || '').trim();
    if (!['views', 'selects', 'checkouts', 'proofs'].includes(step)) {
      return res.status(400).json({ error: 'Invalid funnel step' });
    }
    const eventId = String(req.params.id || '').trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventId)) {
      return res.status(400).json({ error: 'Invalid event ID' });
    }
    await supabase.rpc('ft_track_funnel', { p_event_id: eventId, p_step: step });
    const rawSource = String(req.body?.source || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
    if (rawSource) {
      supabase.rpc('ft_track_source', { p_event_id: eventId, p_source: rawSource, p_step: step }).then(() => {}).catch(() => {});
    }
    res.json({ ok: true });
  } catch {
    res.json({ ok: false });
  }
});

module.exports = router;