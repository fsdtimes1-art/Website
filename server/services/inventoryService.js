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

// The ft_checkout_stock trigger releases inventory inside the same transaction.
// Never expire any order that already has an uploaded payment screenshot.
async function expireUnpaidHolds() {
  const {data,error} = await supabase.from('purchases').update({status:'expired'})
    .in('status',['awaiting_transfer','correction_requested'])
    .is('proof_submitted_at', null)
    .is('proof_storage_path', null)
    .lt('hold_expires_at',new Date().toISOString()).select('id');
  if (error) throw error;
  return data.length;
}

module.exports = {
  reserveSeatsAtomic,
  releaseSeatsAtomic,
  releasePromoCode,
  expireUnpaidHolds,
};
