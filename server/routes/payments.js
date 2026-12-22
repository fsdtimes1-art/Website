const express  = require('express');
const router   = express.Router();
const crypto   = require('crypto');
const multer   = require('multer');
const supabase = require('../lib/supabase');
const { generateTicketsAndSendEmails } = require('../services/ticketService');
const { reserveSeatsAtomic, releaseSeatsAtomic, expireUnpaidHolds } = require('../services/inventoryService');
const { createRateLimiter } = require('../lib/rateLimit');

const reserveLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 8, message: 'Too many reservation attempts. Please wait a few minutes.' });
const lookupLimiter  = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 15, message: 'Too many lookup attempts. Please try again later.' });
const promoLimiter   = createRateLimiter({ windowMs: 5 * 60 * 1000, max: 20, message: 'Too many promo attempts. Please wait a moment.' });

const HOLD_MINUTES = Number(process.env.TRANSFER_HOLD_MINUTES || 30);

const proofUpload = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 5 * 1024 * 1024 }, // 5 MB max
});

function detectImageType(buffer) {
  if (!buffer || buffer.length < 8) return null;
  // JPEG magic bytes: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  return null;
}

function isDirectTransferConfigured(ev) {
  return Boolean(
    ev &&
    ev.direct_transfer_enabled &&
    String(ev.direct_transfer_method || '').trim() &&
    String(ev.direct_transfer_account_title || '').trim() &&
    String(ev.direct_transfer_account_number || '').trim()
  );
}

const VARIANT_ID = '1738929';

const DEFAULT_SERVICE_FEE = 220;
function feesFor(category, quantity) {
  const configuredFee = category?.service_fee == null ? NaN : Number(category.service_fee);
  const feePerCategoryUnit = Number.isFinite(configuredFee) && configuredFee >= 0
    ? configuredFee
    : DEFAULT_SERVICE_FEE;
  return feePerCategoryUnit * Number(quantity);
}

// Must mirror client/src/lib/api.js computeDiscountAmount
function discountFor(subtotal, discounts = []) {
  const amount = (discounts || []).reduce((sum, d) => {
    const val = Number(d.value) || 0;
    return sum + (d.type === 'percent' ? (subtotal * val / 100) : val);
  }, 0);
  return Math.min(amount, subtotal);
}

async function resolvePromo(eventId, rawCode, afterEventDiscountSubtotal, claim = false) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return { ok: true, promo: null, promoDiscount: 0 };

  const { data: promos, error } = await supabase
    .from('promo_codes')
    .select('*')
    .eq('is_active', true);

  if (error) return { ok: false, error: error.message };

  const match = (promos || []).find(
    (p) => String(p.code || '').trim().toUpperCase() === code && (!p.event_id || p.event_id === eventId)
  );
  if (!match) return { ok: false, error: `Promo code "${code}" is invalid for this event` };
  if (match.expires_at && new Date(match.expires_at).getTime() <= Date.now()) {
    return { ok: false, error: `Promo code "${code}" has expired` };
  }
  if (match.max_uses != null && Number(match.used_count || 0) >= Number(match.max_uses)) {
    return { ok: false, error: `Promo code "${code}" has reached its usage limit` };
  }

  if (claim) {
    const { data: claimed, error: cErr } = await supabase.rpc('claim_promo_code', { p_promo_id: match.id });
    if (cErr || !claimed || claimed.length === 0) {
      return { ok: false, error: `Promo code "${code}" is no longer available` };
    }
  }

  const rawVal = Number(match.discount_value || 0);
  const disc = match.discount_type === 'percent'
    ? Math.round((afterEventDiscountSubtotal * rawVal) / 100)
    : rawVal;

  return {
    ok: true,
    promo: match,
    promoCode: code,
    promoDiscount: Math.min(Math.max(disc, 0), Math.max(afterEventDiscountSubtotal, 0)),
  };
}

// POST /api/payments/validate-promo
router.post('/validate-promo', promoLimiter, async (req, res) => {
  try {
    const { eventId, categoryId, quantity = 1, code } = req.body || {};
    if (!eventId || !code) {
      return res.status(400).json({ error: 'Event and promo code are required' });
    }
    let afterEventSubtotal = 0;
    if (categoryId) {
      const { data: cat } = await supabase
        .from('seat_categories')
        .select('price, events(discounts)')
        .eq('id', categoryId)
        .maybeSingle();
      if (cat) {
        const sub = Number(cat.price) * Number(quantity || 1);
        const evDisc = discountFor(sub, cat.events?.discounts || []);
        afterEventSubtotal = Math.max(sub - evDisc, 0);
      }
    }
    const result = await resolvePromo(eventId, code, afterEventSubtotal, false);
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({
      valid: true,
      code: result.promoCode,
      discountType: result.promo.discount_type,
      discountValue: Number(result.promo.discount_value),
      promoDiscount: result.promoDiscount,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/payments/create-checkout
router.post('/create-checkout', async (req, res) => {
  try {
    const { eventId, categoryId, quantity, buyerName, buyerEmail, buyerPhone, ticketNames } = req.body;

    if (!eventId || !categoryId || !quantity || !buyerName || !buyerEmail) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    if (!Array.isArray(ticketNames) || ticketNames.length !== Number(quantity) || ticketNames.some(n => !n || !n.trim())) {
      return res.status(400).json({ error: 'A name is required for each ticket' });
    }

    const { data: category, error: catError } = await supabase
      .from('seat_categories')
      .select('*, events(*)')
      .eq('id', categoryId)
      .single();

    if (catError || !category) {
      return res.status(404).json({ error: 'Category not found' });
    }
    if (category.events && category.events.whatsapp_enabled === false) {
      return res.status(400).json({ error: 'WhatsApp checkout is disabled for this event' });
    }
    if (category.events && category.events.sales_close_at && new Date(category.events.sales_close_at).getTime() <= Date.now()) {
      return res.status(400).json({ error: 'Ticket sales for this event have closed' });
    }
    const maxPerOrder = Math.min(50, Math.max(1, Number(category.events?.max_tickets_per_order || 10)));
    if (qty > maxPerOrder) {
      return res.status(400).json({ error: `Maximum ${maxPerOrder} ticket(s) allowed per order` });
    }

    const available = category.total_seats - category.sold_seats;
    if (quantity > available) {
      return res.status(400).json({ error: `Only ${available} seat(s) available` });
    }

    const subtotal       = category.price * quantity;
    const discountAmount = discountFor(subtotal, category.events.discounts);
    const totalAmount    = subtotal - discountAmount + feesFor(category, quantity);

    // Save pending purchase first so we have an ID for the redirect URL
    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .insert({
        buyer_name:   buyerName,
        buyer_email:  buyerEmail,
        buyer_phone:  buyerPhone || '',
        event_id:     eventId,
        total_amount: totalAmount,
        status:       'pending',
      })
      .select()
      .single();

    if (purchaseError) throw purchaseError;

    // Create Lemon Squeezy checkout session
    const lsResponse = await fetch('https://api.lemonsqueezy.com/v1/checkouts', {
      method: 'POST',
      headers: {
        'Accept':        'application/vnd.api+json',
        'Content-Type':  'application/vnd.api+json',
        'Authorization': `Bearer ${process.env.LEMONSQUEEZY_API_KEY}`,
      },
      body: JSON.stringify({
        data: {
          type: 'checkouts',
          attributes: {
            custom_price: totalAmount * 100,
            checkout_data: {
              email: buyerEmail,
              name:  buyerName,
              custom: {
                purchase_id:  purchase.id,
                event_id:     eventId,
                category_id:  categoryId,
                quantity:     String(quantity),
                buyer_name:   buyerName,
                buyer_email:  buyerEmail,
                buyer_phone:  buyerPhone || '',
                total_amount: String(totalAmount),
                ticket_names: JSON.stringify(ticketNames),
              },
            },
            checkout_options: {
              embed: true,
            },
            product_options: {
              name: `${category.events.name} — ${category.name}`,
            },
          },
          relationships: {
            store: {
              data: { type: 'stores', id: String(process.env.LEMONSQUEEZY_STORE_ID) },
            },
            variant: {
              data: { type: 'variants', id: VARIANT_ID },
            },
          },
        },
      }),
    });

    const lsData = await lsResponse.json();

    if (!lsResponse.ok) {
      // Log the real error so you can see it in server logs
      console.error('Lemon Squeezy error:', JSON.stringify(lsData, null, 2));
      // Clean up the pending purchase
      await supabase.from('purchases').delete().eq('id', purchase.id);
      // Return the actual LS error message to help debug
      const lsError = lsData?.errors?.[0]?.detail || 'Could not create payment link';
      return res.status(500).json({ error: lsError });
    }

    const checkoutUrl = lsData.data.attributes.url;
    res.json({ checkoutUrl, purchaseId: purchase.id });

  } catch (err) {
    console.error('Checkout error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/payments/create-whatsapp-order
// Creates a pending purchase with no payment gateway involved.
// Admin verifies manually after receiving payment via WhatsApp.
router.post('/create-whatsapp-order', async (req, res) => {
  try {
    const { eventId, categoryId, quantity, buyerName, buyerEmail, buyerPhone, ticketNames, promoCode } = req.body;
    const qty = Number(quantity);

    if (!eventId || !categoryId || !qty || qty < 1 || qty > 10 || !buyerName || !buyerEmail) {
      return res.status(400).json({ error: 'Missing or invalid required fields' });
    }

    if (!Array.isArray(ticketNames) || ticketNames.length !== qty || ticketNames.some(n => !n || !n.trim())) {
      return res.status(400).json({ error: 'A name is required for each ticket' });
    }

    const { data: category, error: catError } = await supabase
      .from('seat_categories')
      .select('*, events(*)')
      .eq('id', categoryId)
      .single();

    if (catError || !category) {
      return res.status(404).json({ error: 'Category not found' });
    }
    if (category.events && category.events.whatsapp_enabled === false) {
      return res.status(400).json({ error: 'WhatsApp checkout is disabled for this event' });
    }
    if (category.events && category.events.sales_close_at && new Date(category.events.sales_close_at).getTime() <= Date.now()) {
      return res.status(400).json({ error: 'Ticket sales for this event have closed' });
    }
    const maxPerOrder = Math.min(50, Math.max(1, Number(category.events?.max_tickets_per_order || 10)));
    if (qty > maxPerOrder) {
      return res.status(400).json({ error: `Maximum ${maxPerOrder} ticket(s) allowed per order` });
    }

    const available = category.total_seats - category.sold_seats;
    if (qty > available) {
      return res.status(400).json({ error: `Only ${available} seat(s) available` });
    }

    const subtotal       = Number(category.price) * qty;
    const discountAmount = discountFor(subtotal, category.events.discounts);
    const afterEvDisc    = Math.max(subtotal - discountAmount, 0);
    const promoRes       = await resolvePromo(eventId, promoCode, afterEvDisc, true);
    if (!promoRes.ok) {
      return res.status(400).json({ error: promoRes.error });
    }
    const totalAmount    = Math.max(afterEvDisc - promoRes.promoDiscount, 0) + feesFor(category, qty);

    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .insert({
        buyer_name:     buyerName.trim(),
        buyer_email:    buyerEmail.trim().toLowerCase(),
        buyer_phone:    (buyerPhone || '').trim(),
        event_id:       eventId,
        category_id:    categoryId,
        quantity:       qty,
        total_amount:   totalAmount,
        status:         'whatsapp_pending',
        ticket_names:   ticketNames.map(n => n.trim()),
        promo_code:     promoRes.promoCode || null,
        promo_discount: promoRes.promoDiscount || 0,
      })
      .select()
      .single();

    if (purchaseError) throw purchaseError;

    res.json({ purchaseId: purchase.id, totalAmount, promoDiscount: promoRes.promoDiscount || 0 });
  } catch (err) {
    console.error('WhatsApp order error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// DIRECT TRANSFER CHECKOUT (no payment gateway)
// ============================================================

// POST /api/payments/direct-transfer/reserve
router.post('/direct-transfer/reserve', reserveLimiter, async (req, res) => {
  try {
    await expireUnpaidHolds();

    const { eventId, categoryId, quantity, buyerName, buyerEmail, buyerPhone, ticketNames, promoCode } = req.body;
    const qty = Number(quantity);

    if (!eventId || !categoryId || !qty || qty < 1 || qty > 50 || !buyerName || !buyerEmail) {
      return res.status(400).json({ error: 'Missing or invalid required fields' });
    }

    if (!Array.isArray(ticketNames) || ticketNames.length !== qty || ticketNames.some(n => !n || !n.trim())) {
      return res.status(400).json({ error: 'A name is required for each ticket' });
    }

    const { data: category, error: catError } = await supabase
      .from('seat_categories')
      .select('*, events(*)')
      .eq('id', categoryId)
      .eq('event_id', eventId)
      .single();

    if (catError || !category || !category.events) {
      return res.status(404).json({ error: 'Event or category not found' });
    }

    const event = category.events;
    if (!event.is_active) {
      return res.status(400).json({ error: 'Event ticket sales are currently closed' });
    }
    if (event.sales_close_at && new Date(event.sales_close_at).getTime() <= Date.now()) {
      return res.status(400).json({ error: 'Ticket sales for this event have closed' });
    }
    const maxPerOrder = Math.min(50, Math.max(1, Number(event.max_tickets_per_order || 10)));
    if (qty > maxPerOrder) {
      return res.status(400).json({ error: `Maximum ${maxPerOrder} ticket(s) allowed per order` });
    }

    if (!isDirectTransferConfigured(event)) {
      return res.status(400).json({ error: 'Direct transfer is not enabled for this event' });
    }

    // Validate promo code before reserving seats
    const subtotal       = Number(category.price) * qty;
    const discountAmount = discountFor(subtotal, event.discounts);
    const afterEvDisc    = Math.max(subtotal - discountAmount, 0);
    const promoRes       = await resolvePromo(eventId, promoCode, afterEvDisc, true);
    if (!promoRes.ok) {
      return res.status(400).json({ error: promoRes.error });
    }

    // Atomic seat reservation
    const reservation = await reserveSeatsAtomic(categoryId, qty);
    if (!reservation.ok) {
      return res.status(400).json({ error: reservation.error });
    }

    const fees           = feesFor(category, qty);
    const totalAmount    = Math.max(afterEvDisc - promoRes.promoDiscount, 0) + fees;

    const accessToken   = crypto.randomBytes(24).toString('hex');
    const transferRef   = `FT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const holdMins      = Math.min(180, Math.max(5, Number(event.direct_transfer_hold_minutes || HOLD_MINUTES)));
    const holdExpiresAt = new Date(Date.now() + holdMins * 60 * 1000).toISOString();

    const instructionsSnapshot = {
      method:         event.direct_transfer_method,
      accountTitle:   event.direct_transfer_account_title,
      accountNumber:  event.direct_transfer_account_number,
      instructions:   event.direct_transfer_instructions || '',
      eventName:      event.name,
      categoryName:   category.name,
      quantity:       qty,
      subtotal,
      discountAmount,
      promoCode:      promoRes.promoCode || null,
      promoDiscount:  promoRes.promoDiscount || 0,
      fees,
      totalAmount,
    };

    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .insert({
        buyer_name:                     buyerName.trim(),
        buyer_email:                    buyerEmail.trim().toLowerCase(),
        buyer_phone:                    (buyerPhone || '').trim(),
        event_id:                       eventId,
        category_id:                    categoryId,
        quantity:                       qty,
        total_amount:                   totalAmount,
        status:                         'awaiting_transfer',
        ticket_names:                   ticketNames.map(n => n.trim()),
        access_token:                   accessToken,
        transfer_ref:                   transferRef,
        hold_expires_at:                holdExpiresAt,
        transfer_instructions_snapshot: instructionsSnapshot,
        promo_code:                     promoRes.promoCode || null,
        promo_discount:                 promoRes.promoDiscount || 0,
        added_by:                       'direct_transfer',
      })
      .select()
      .single();

    if (purchaseError) {
      await releaseSeatsAtomic(categoryId, qty);
      throw purchaseError;
    }

    res.status(201).json({
      purchaseId:   purchase.id,
      accessToken,
      transferRef,
      holdExpiresAt,
      totalAmount,
      instructions: instructionsSnapshot,
      status:       purchase.status,
    });
  } catch (err) {
    console.error('Direct transfer reserve error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/payments/claim-free — instant ticket issuance when server-computed total === 0
router.post('/claim-free', reserveLimiter, async (req, res) => {
  try {
    await expireUnpaidHolds();

    const { eventId, categoryId, quantity, buyerName, buyerEmail, buyerPhone, ticketNames, promoCode } = req.body;
    const qty = Number(quantity);

    if (!eventId || !categoryId || !qty || qty < 1 || qty > 50 || !buyerName || !buyerEmail) {
      return res.status(400).json({ error: 'Missing or invalid required fields' });
    }
    if (!Array.isArray(ticketNames) || ticketNames.length !== qty || ticketNames.some(n => !n || !n.trim())) {
      return res.status(400).json({ error: 'A name is required for each ticket' });
    }

    const { data: category, error: catError } = await supabase
      .from('seat_categories')
      .select('*, events(*)')
      .eq('id', categoryId)
      .eq('event_id', eventId)
      .single();

    if (catError || !category || !category.events) {
      return res.status(404).json({ error: 'Event or category not found' });
    }

    const event = category.events;
    if (!event.is_active) {
      return res.status(400).json({ error: 'Event ticket sales are currently closed' });
    }
    if (event.sales_close_at && new Date(event.sales_close_at).getTime() <= Date.now()) {
      return res.status(400).json({ error: 'Ticket sales for this event have closed' });
    }
    const maxPerOrder = Math.min(50, Math.max(1, Number(event.max_tickets_per_order || 10)));
    if (qty > maxPerOrder) {
      return res.status(400).json({ error: `Maximum ${maxPerOrder} ticket(s) allowed per order` });
    }

    const subtotal       = Number(category.price) * qty;
    const discountAmount = discountFor(subtotal, event.discounts);
    const afterEvDisc    = Math.max(subtotal - discountAmount, 0);
    const promoRes       = await resolvePromo(eventId, promoCode, afterEvDisc, false);
    if (!promoRes.ok) return res.status(400).json({ error: promoRes.error });

    const fees        = feesFor(category, qty);
    const totalAmount = Math.max(afterEvDisc - promoRes.promoDiscount, 0) + fees;
    if (totalAmount > 0) {
      return res.status(400).json({ error: `Order total is PKR ${totalAmount} — payment is required.` });
    }

    // Claim promo & reserve seats atomically
    if (promoCode) {
      const claimRes = await resolvePromo(eventId, promoCode, afterEvDisc, true);
      if (!claimRes.ok) return res.status(400).json({ error: claimRes.error });
    }
    const reservation = await reserveSeatsAtomic(categoryId, qty);
    if (!reservation.ok) {
      return res.status(400).json({ error: reservation.error });
    }

    const accessToken = crypto.randomBytes(24).toString('hex');
    const transferRef = `FREE-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const { data: purchase, error: purchaseError } = await supabase
      .from('purchases')
      .insert({
        buyer_name:     buyerName.trim(),
        buyer_email:    buyerEmail.trim().toLowerCase(),
        buyer_phone:    (buyerPhone || '').trim(),
        event_id:       eventId,
        category_id:    categoryId,
        quantity:       qty,
        total_amount:   0,
        status:         'completed',
        ticket_names:   ticketNames.map(n => n.trim()),
        access_token:   accessToken,
        transfer_ref:   transferRef,
        promo_code:     promoRes.promoCode || null,
        promo_discount: promoRes.promoDiscount || 0,
        added_by:       'free_claim',
      })
      .select()
      .single();

    if (purchaseError) {
      await releaseSeatsAtomic(categoryId, qty);
      throw purchaseError;
    }

    const tickets = await generateTicketsAndSendEmails({
      purchaseId:  purchase.id,
      eventId,
      categoryId,
      quantity:    qty,
      buyerName:   buyerName.trim(),
      buyerEmail:  buyerEmail.trim().toLowerCase(),
      buyerPhone:  (buyerPhone || '').trim(),
      totalAmount: 0,
      ticketNames: ticketNames.map(n => n.trim()),
      isPr:        false,
    });

    res.status(201).json({
      purchaseId:  purchase.id,
      accessToken,
      transferRef,
      totalAmount: 0,
      status:      'completed',
      tickets,
    });
  } catch (err) {
    console.error('Free claim error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/payments/direct-transfer/:id/proof
router.post('/direct-transfer/:id/proof', lookupLimiter, (req, res, next) => {
  proofUpload.single('screenshot')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'Screenshot must be 5 MB or smaller' });
      }
      return res.status(400).json({ error: err.message });
    }
    next();
  });
}, async (req, res) => {
  try {
    const token = String(req.body.accessToken || req.query.token || '').trim();
    const transactionRef = String(req.body.transactionRef || '').trim();

    if (!token) {
      return res.status(403).json({ error: 'Private access token required' });
    }
    if (!transactionRef || transactionRef.length < 3) {
      return res.status(400).json({ error: 'Valid transaction reference ID is required' });
    }
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'Payment screenshot (JPG or PNG) is required' });
    }

    const imgType = detectImageType(req.file.buffer);
    if (!imgType) {
      return res.status(400).json({ error: 'Invalid image file. Only genuine JPG or PNG screenshots are allowed.' });
    }

    const { data: purchase, error: pErr } = await supabase
      .from('purchases')
      .select('*')
      .eq('id', req.params.id)
      .single();

    if (pErr || !purchase) {
      return res.status(404).json({ error: 'Booking not found' });
    }
    if (purchase.access_token !== token) {
      return res.status(403).json({ error: 'Invalid access token for this booking' });
    }
    if (purchase.status === 'completed') {
      return res.status(400).json({ error: 'This booking is already approved and tickets are issued.' });
    }
    if (purchase.status === 'rejected') {
      return res.status(400).json({ error: 'This booking was rejected. Please place a new order.' });
    }

    // Handle late submission if hold already expired
    let lateSubmission = Boolean(purchase.late_submission);
    if (purchase.status === 'expired') {
      const reReserve = await reserveSeatsAtomic(purchase.category_id, purchase.quantity || 1);
      if (!reReserve.ok) {
        lateSubmission = true;
        return res.status(409).json({
          error: 'Your reservation hold expired and those seats were sold. Please contact support with your transfer reference for a refund or alternative.',
          expired: true,
        });
      }
      lateSubmission = true;
    }

    const storagePath = `proofs/${purchase.id}-${Date.now()}.${imgType.ext}`;
    const { error: upErr } = await supabase.storage
      .from('payment-proofs')
      .upload(storagePath, req.file.buffer, {
        contentType: imgType.mime,
        upsert:      true,
      });

    if (upErr) throw upErr;

    const { data: updated, error: updErr } = await supabase
      .from('purchases')
      .update({
        status:             'under_review',
        transaction_ref:    transactionRef,
        proof_storage_path: storagePath,
        proof_mime_type:    imgType.mime,
        proof_submitted_at: new Date().toISOString(),
        review_reason:      null,
        late_submission:    lateSubmission,
      })
      .eq('id', purchase.id)
      .select()
      .single();

    if (updErr) throw updErr;

    res.json({
      purchaseId:     updated.id,
      status:         updated.status,
      transactionRef: updated.transaction_ref,
      submittedAt:    updated.proof_submitted_at,
      lateSubmission: updated.late_submission,
    });
  } catch (err) {
    console.error('Proof upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/payments/order/:id — private order tracking (requires token or verified email)
router.get('/order/:id', async (req, res) => {
  try {
    await expireUnpaidHolds();

    const token = String(req.query.token || '').trim();
    const email = String(req.query.email || '').trim().toLowerCase();

    const { data: purchase, error } = await supabase
      .from('purchases')
      .select('*, events(name, date, venue), tickets(id, seat_number, buyer_name, qr_code, scanned, voided)')
      .eq('id', req.params.id)
      .single();

    if (error || !purchase) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const tokenOk = Boolean(token && purchase.access_token && token === purchase.access_token);
    const emailOk = Boolean(email && purchase.buyer_email && email === purchase.buyer_email.toLowerCase());
    if (!tokenOk && !emailOk) {
      return res.status(403).json({ error: 'Private order token or verified email is required' });
    }

    res.json({
      purchaseId:     purchase.id,
      transferRef:    purchase.transfer_ref,
      status:         purchase.status,
      buyerName:      purchase.buyer_name,
      buyerEmail:     purchase.buyer_email,
      quantity:       purchase.quantity,
      totalAmount:    purchase.total_amount,
      holdExpiresAt:  purchase.hold_expires_at,
      transactionRef: purchase.transaction_ref,
      submittedAt:    purchase.proof_submitted_at,
      reviewReason:   purchase.review_reason,
      lateSubmission: purchase.late_submission,
      instructions:   purchase.transfer_instructions_snapshot,
      event:          purchase.events,
      tickets:        purchase.status === 'completed' ? (purchase.tickets || []) : [],
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/payments/order/lookup — private retrieval by orderRef + verified email
router.post('/order/lookup', lookupLimiter, async (req, res) => {
  try {
    await expireUnpaidHolds();
    const orderRef = String(req.body.orderRef || '').trim();
    const email    = String(req.body.email || '').trim().toLowerCase();

    if (!orderRef || !email) {
      return res.status(400).json({ error: 'Order reference and email are both required' });
    }

    const { data: candidates, error } = await supabase
      .from('purchases')
      .select('id, transfer_ref, access_token, buyer_email, status')
      .eq('buyer_email', email);

    if (error) throw error;

    const match = (candidates || []).find(p =>
      p.id.toLowerCase() === orderRef.toLowerCase() ||
      p.id.slice(-10).toLowerCase() === orderRef.toLowerCase() ||
      (p.transfer_ref && p.transfer_ref.toLowerCase() === orderRef.toLowerCase())
    );

    if (!match) {
      return res.status(404).json({ error: 'No matching order found for that reference and email' });
    }

    res.json({
      purchaseId:  match.id,
      accessToken: match.access_token,
      transferRef: match.transfer_ref,
      status:      match.status,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// GET /api/payments/session/:id — used by PaymentSuccess page
router.get('/session/:id', async (req, res) => {
  try {
    const { data: purchase, error } = await supabase
      .from('purchases')
      .select('*')
      .eq('id', req.params.id)
      .single();

    if (error || !purchase) {
      return res.status(404).json({ error: 'Purchase not found' });
    }

    res.json({
      status:        purchase.status === 'completed' ? 'COMPLETED' : 'PENDING',
      customerEmail: purchase.buyer_email,
      amount:        purchase.total_amount,
      metadata: {
        purchaseId: purchase.id,
        buyerName:  purchase.buyer_name,
        buyerEmail: purchase.buyer_email,
        eventId:    purchase.event_id,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// POST /api/payments/webhook
// Lemon Squeezy calls this after payment — needs raw body (set in index.js)
router.post('/webhook', async (req, res) => {
  const secret    = process.env.LEMONSQUEEZY_WEBHOOK_SECRET;
  const signature = String(req.headers['x-signature'] || '');

  if (!secret) {
    return res.status(503).json({ error: 'Webhook not configured' });
  }
  if (!signature) {
    return res.status(401).json({ error: 'No signature' });
  }

  const hmac   = crypto.createHmac('sha256', secret);
  const digest = hmac.update(req.body).digest('hex');

  const sigBuf = Buffer.from(signature, 'utf8');
  const digBuf = Buffer.from(digest, 'utf8');
  if (sigBuf.length !== digBuf.length || !crypto.timingSafeEqual(sigBuf, digBuf)) {
    console.warn('Invalid webhook signature');
    return res.status(401).json({ error: 'Invalid signature' });
  }

  let payload;
  try {
    payload = JSON.parse(req.body.toString());
  } catch {
    return res.status(400).json({ error: 'Invalid JSON' });
  }

  const eventName  = payload.meta?.event_name;
  const orderData  = payload.data?.attributes;
  const customData = payload.meta?.custom_data;

  if (eventName === 'order_created' && orderData?.status === 'paid') {
    const {
      purchase_id, event_id, category_id,
      quantity, buyer_name, buyer_email, buyer_phone, total_amount, ticket_names,
    } = customData || {};

    let parsedTicketNames = [];
    try { parsedTicketNames = JSON.parse(ticket_names || '[]'); } catch (_) {}

    let parsedExtraNames = [];
    try { parsedExtraNames = JSON.parse(customData?.extra_names || '[]'); } catch (_) {}

    // Mark purchase completed
    await supabase
      .from('purchases')
      .update({
        status:            'completed',
        lemon_order_id: String(payload.data.id),
      })
      .eq('id', purchase_id);

    // Increment sold_seats
    const { data: cat } = await supabase
      .from('seat_categories')
      .select('sold_seats')
      .eq('id', category_id)
      .single();

    if (cat) {
      await supabase
        .from('seat_categories')
        .update({ sold_seats: cat.sold_seats + parseInt(quantity) })
        .eq('id', category_id);
    }

    // Generate tickets & send emails
    generateTicketsAndSendEmails({
      purchaseId:  purchase_id,
      eventId:     event_id,
      categoryId:  category_id,
      quantity:    parseInt(quantity),
      buyerName:   buyer_name,
      buyerEmail:  buyer_email,
      buyerPhone:  buyer_phone || '',
      totalAmount: parseInt(total_amount),
      ticketNames: parsedTicketNames,
    }).catch(console.error);
  }

  res.status(200).json({ received: true });
});

module.exports = router;
