const supabase = require('../lib/supabase');

/**
 * Atomically reserves `qty` seats on `categoryId`.
 * Returns { ok: true, remaining } or { ok: false, error }.
 */
async function reserveSeatsAtomic(categoryId, qty) {
  const n = Number(qty);
  if (!categoryId || !Number.isFinite(n) || n < 1) {
    return { ok: false, error: 'Invalid category or quantity' };
  }

  const { data, error } = await supabase.rpc('reserve_event_seats', {
    p_category_id: categoryId,
    p_qty:         n,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  if (!data || data.length === 0) {
    const { data: cat } = await supabase
      .from('seat_categories')
      .select('total_seats, sold_seats')
      .eq('id', categoryId)
      .maybeSingle();

    const remaining = cat ? Math.max(0, Number(cat.total_seats || 0) - Number(cat.sold_seats || 0)) : 0;
    return { ok: false, error: `Only ${remaining} seat(s) available` };
  }

  return { ok: true, remaining: data[0].remaining };
}

/**
 * Atomically releases `qty` seats on `categoryId`.
 */
async function releaseSeatsAtomic(categoryId, qty) {
  const n = Number(qty);
  if (!categoryId || !Number.isFinite(n) || n < 1) return;

  await supabase.rpc('release_event_seats', {
    p_category_id: categoryId,
    p_qty:         n,
  });
}

async function releasePromoCode(eventId, promoCode) {
  const code = String(promoCode || '').trim();
  if (!eventId || !code) return;
  try {
    await supabase.rpc('release_promo_code', {
      p_event_id: eventId,
      p_code:     code,
    });
  } catch {
    // Ignore if RPC not yet applied
  }
}

/**
 * Expires unpaid `awaiting_transfer` holds whose `hold_expires_at` has passed
 * AND `proof_submitted_at` is NULL (never expires orders with submitted proof).
 * Uses conditional update so seats and promo uses are released at most once.
 */
async function expireUnpaidHolds() {
  const nowIso = new Date().toISOString();
  const { data: candidates, error } = await supabase
    .from('purchases')
    .select('id, event_id, category_id, quantity, promo_code, hold_expires_at, proof_submitted_at')
    .eq('status', 'awaiting_transfer')
    .is('proof_submitted_at', null)
    .lt('hold_expires_at', nowIso);

  if (error || !candidates || candidates.length === 0) return 0;

  let expiredCount = 0;
  for (const p of candidates) {
    const { data: updated } = await supabase
      .from('purchases')
      .update({ status: 'expired' })
      .eq('id', p.id)
      .eq('status', 'awaiting_transfer')
      .is('proof_submitted_at', null)
      .select('id');

    if (updated && updated.length > 0) {
      await releaseSeatsAtomic(p.category_id, p.quantity || 1);
      if (p.promo_code) await releasePromoCode(p.event_id, p.promo_code);
      expiredCount++;
    }
  }
  return expiredCount;
}

module.exports = {
  reserveSeatsAtomic,
  releaseSeatsAtomic,
  releasePromoCode,
  expireUnpaidHolds,
};
