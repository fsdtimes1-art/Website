const {quote,packageSize,personFee}=require('../services/pricing')
const express  = require('express');
const router   = express.Router();
const crypto   = require('crypto');
const {receiveProof,cleanProof}=require('../services/paymentProof');
const {notifyOrder}=require('../services/orderAlerts');
router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next()});
const supabase = require('../lib/supabase');
const { generateTicketsAndSendEmails } = require('../services/ticketService');
const { expireUnpaidHolds } = require('../services/inventoryService');
const { createRateLimiter } = require('../lib/rateLimit');

const reserveLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 8, message: 'Too many reservation attempts. Please wait a few minutes.' });
const lookupLimiter  = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 15, message: 'Too many lookup attempts. Please try again later.' });
const promoLimiter   = createRateLimiter({ windowMs: 5 * 60 * 1000, max: 20, message: 'Too many promo attempts. Please wait a moment.' });

const HOLD_MINUTES = Number(process.env.TRANSFER_HOLD_MINUTES || 30);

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

function feesFor(category, quantity) {
  return Math.round(personFee(category)*quantity*100)/100;
}

// Must mirror client/src/lib/api.js computeDiscountAmount
function discountFor(subtotal, discounts = [], event = null, qty = 1) {
  let amount = (discounts || []).reduce((sum, d) => {
    const val = Number(d.value) || 0;
    return sum + (d.type === 'percent' ? (subtotal * val / 100) : val);
  }, 0);
  const gMin = Number(event?.group_min_qty || 0);
  const gPct = Number(event?.group_discount_percent || 0);
  if (gMin >= 2 && gPct > 0 && gPct <= 100 && Number(qty || 1) >= gMin) {
    amount += Math.round((subtotal * gPct) / 100);
  }
  return Math.min(amount, subtotal);
}

async function isBlockedBuyer(email, phone) {
  const checks = [];
  const e = String(email || '').trim().toLowerCase();
  const p = String(phone || '').replace(/\D/g, '').slice(-10);
  if (e) checks.push(e);
  if (p && p.length >= 7) checks.push(p);
  if (!checks.length) return false;
  try {
    const { data } = await supabase.from('ft_blocklist').select('id').in('identifier', checks).limit(1);
    return Boolean(data && data.length > 0);
  } catch {
    return false;
  }
}

async function resolvePromo(eventId, rawCode, afterEventDiscountSubtotal, qty = 1) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return { ok: true, promo: null, promoDiscount: 0 };

  const { data: promos, error } = await supabase
    .from('promo_codes')
    .select('*')
    .eq('is_active', true);

  if (error) return { ok: false, error: error.message };

  const match = (promos || []).sort((a,b)=>Number(!!b.event_id)-Number(!!a.event_id)).find(
    (p) => String(p.code || '').trim().toUpperCase() === code && (!p.event_id || p.event_id === eventId)
  );
  if (!match) return { ok: false, error: `Promo code "${code}" is invalid for this event` };
  if (match.expires_at && new Date(match.expires_at).getTime() <= Date.now()) {
    return { ok: false, error: `Promo code "${code}" has expired` };
  }
  const minQty = Math.max(1, Number(match.min_quantity || 1));
  if (Number(qty || 1) < minQty) {
    return { ok: false, error: `Promo code "${code}" requires at least ${minQty} ticket(s)` };
  }
  if (match.max_uses != null && Number(match.used_count || 0) >= Number(match.max_uses)) {
    return { ok: false, error: `Promo code "${code}" has reached its usage limit` };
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
        .select('*, events(*)')
        .eq('id', categoryId)
        .maybeSingle();
      if (cat) {
        if(cat.event_id!==eventId || !Number.isSafeInteger(Number(quantity)) || Number(quantity)<1 || Number(quantity)%packageSize(cat))
          return res.status(400).json({error:'Select a complete ticket package.'})
        const sub = quote(cat,Number(quantity||1)).subtotal;
        const evDisc = discountFor(sub, cat.events?.discounts || [], cat.events, Number(quantity || 1));
        afterEventSubtotal = Math.max(sub - evDisc, 0);
      }
    }
    const result = await resolvePromo(eventId, code, afterEventSubtotal, Number(quantity || 1));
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
  if (process.env.ENABLE_LEGACY_GATEWAY !== 'true') return res.sendStatus(404);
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
    if (category.event_id!==eventId || !category.events?.is_active) return res.status(400).json({error:'Event or category unavailable'});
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
router.post('/create-whatsapp-order', reserveLimiter, async (req, res) => {
  try {
    const { eventId, categoryId, quantity, buyerName, buyerEmail, buyerPhone, ticketNames, promoCode } = req.body;
    const qty = Number(quantity);
    if (!Number.isSafeInteger(qty) || qty<1) return res.status(400).json({error:'Invalid quantity'});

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
      .single();

    if (catError || !category) {
      return res.status(404).json({ error: 'Category not found' });
    }
    if (category.event_id!==eventId || !category.events?.is_active) return res.status(400).json({error:'Event or category unavailable'});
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

    if (await isBlockedBuyer(buyerEmail, buyerPhone)) {
      return res.status(403).json({ error: 'Booking unavailable for this contact. Please contact support.' });
    }
    if(qty%packageSize(category)!==0) return res.status(400).json({error:'Select a complete ticket package.'})
    if(req.body.expectedFee!=null && Number(req.body.expectedFee)!==feesFor(category,qty))
      return res.status(409).json({error:'Ticket price changed. Refresh and review your new total.'})
    const {subtotal,units,saving}=quote(category,qty)
    if(req.body.expectedSubtotal!=null && Math.abs(Number(req.body.expectedSubtotal)-subtotal)>0.001)
      return res.status(409).json({error:'Ticket price changed. Refresh and review your new total.'});
    const discountAmount = discountFor(subtotal, category.events.discounts, category.events, qty);
    const afterEvDisc    = Math.max(subtotal - discountAmount, 0);
    const promoRes       = await resolvePromo(eventId, promoCode, afterEvDisc, qty);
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
        alert_id: crypto.randomUUID(), alert_status:'pending',
        ticket_names:   ticketNames.map(n => n.trim()),
        managed_checkout: true, people_per_package:packageSize(category), fee_per_person:personFee(category), early_units:units, early_saving:saving,
        claimed_promo_id: promoRes.promo?.id || null,
        promo_code: promoRes.promoCode || null,
        promo_discount: promoRes.promoDiscount || 0,
        utm_source: String(req.body?.utmSource || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || null,
      })
      .select()
      .single();

    if (purchaseError?.code==='P0001') return res.status(409).json({error:purchaseError.message});
    if (purchaseError) throw purchaseError;

    await notifyOrder(purchase);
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
    if (!Number.isSafeInteger(qty) || qty<1) return res.status(400).json({error:'Invalid quantity'});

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

    if (await isBlockedBuyer(buyerEmail, buyerPhone)) {
      return res.status(403).json({ error: 'Booking unavailable for this contact. Please contact support.' });
    }

    // Validate promo code before reserving seats
    if(qty%packageSize(category)!==0) return res.status(400).json({error:'Select a complete ticket package.'})
    if(req.body.expectedFee!=null && Number(req.body.expectedFee)!==feesFor(category,qty))
      return res.status(409).json({error:'Ticket price changed. Refresh and review your new total.'})
    const {subtotal,units,saving}=quote(category,qty)
    if(req.body.expectedSubtotal!=null && Math.abs(Number(req.body.expectedSubtotal)-subtotal)>0.001)
      return res.status(409).json({error:'Ticket price changed. Refresh and review your new total.'});
    const discountAmount = discountFor(subtotal, event.discounts, event, qty);
    const afterEvDisc    = Math.max(subtotal - discountAmount, 0);
    const promoRes       = await resolvePromo(eventId, promoCode, afterEvDisc, qty);
    if (!promoRes.ok) {
      return res.status(400).json({ error: promoRes.error });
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
      packages:qty/packageSize(category),peoplePerPackage:packageSize(category),
      quantity:       qty,
      subtotal, earlyUnits:units, earlySaving:saving,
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
        managed_checkout: true, people_per_package:packageSize(category), fee_per_person:personFee(category), early_units:units, early_saving:saving,
        claimed_promo_id: promoRes.promo?.id || null,
        promo_code: promoRes.promoCode || null,
        promo_discount:                 promoRes.promoDiscount || 0,
        utm_source:                     String(req.body?.utmSource || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || null,
        added_by:                       'direct_transfer',
      })
      .select()
      .single();

    if (purchaseError) {
      if (purchaseError.code==='P0001') return res.status(400).json({error:purchaseError.message});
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
    if (!Number.isSafeInteger(qty) || qty<1) return res.status(400).json({error:'Invalid quantity'});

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

    if(qty%packageSize(category)!==0) return res.status(400).json({error:'Select a complete ticket package.'})
    if(req.body.expectedFee!=null && Number(req.body.expectedFee)!==feesFor(category,qty))
      return res.status(409).json({error:'Ticket price changed. Refresh and review your new total.'})
    const {subtotal,units,saving}=quote(category,qty)
    if(req.body.expectedSubtotal!=null && Math.abs(Number(req.body.expectedSubtotal)-subtotal)>0.001)
      return res.status(409).json({error:'Ticket price changed. Refresh and review your new total.'});
    const discountAmount = discountFor(subtotal, event.discounts, event, qty);
    const afterEvDisc    = Math.max(subtotal - discountAmount, 0);
    const promoRes       = await resolvePromo(eventId, promoCode, afterEvDisc, qty);
    if (!promoRes.ok) return res.status(400).json({ error: promoRes.error });

    const fees        = feesFor(category, qty);
    const totalAmount = Math.max(afterEvDisc - promoRes.promoDiscount, 0) + fees;
    if (totalAmount > 0) {
      return res.status(400).json({ error: `Order total is PKR ${totalAmount} — payment is required.` });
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
        managed_checkout: true, people_per_package:packageSize(category), fee_per_person:personFee(category), early_units:units, early_saving:saving,
        claimed_promo_id: promoRes.promo?.id || null,
        promo_code: promoRes.promoCode || null,
        promo_discount: promoRes.promoDiscount || 0,
        utm_source: String(req.body?.utmSource || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || null,
        added_by:       'free_claim',
      })
      .select()
      .single();

    if (purchaseError) {
      if (purchaseError.code==='P0001') return res.status(400).json({error:purchaseError.message});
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
router.post('/direct-transfer/:id/proof', lookupLimiter, receiveProof, async (req, res) => {
  try {
    const token=String(req.body.accessToken || '').trim();
    const transactionRef=req.paymentRef;
    if(!token) return res.status(403).json({error:'Private access token required'});
    await expireUnpaidHolds();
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

    if (!['awaiting_transfer','correction_requested','expired'].includes(purchase.status))
      return res.status(409).json({error:'Proof is already under review. Refresh your order.'});
    const cleanImage=await cleanProof(req.file.buffer);
    if(!cleanImage) return res.status(400).json({error:'Please select a readable JPG or PNG under 20 megapixels.'});
    const imgType={ext:'jpg',mime:'image/jpeg'};
    const lateSubmission = purchase.status==='expired' || Boolean(purchase.late_submission);
    const storagePath = 'proofs/'+purchase.id+'-'+crypto.randomUUID()+'.'+imgType.ext;
    const { error: upErr } = await supabase.storage
      .from('payment-proofs')
      .upload(storagePath, cleanImage, {
        contentType: imgType.mime,
        upsert:      false,
      });

    if (upErr) throw upErr;

    const { data: updated, error: updErr } = await supabase
      .from('purchases')
      .update({
        status:             'under_review',
        alert_id:crypto.randomUUID(), alert_status:'pending',
        transaction_ref:    transactionRef,
        proof_storage_path: storagePath,
        proof_digest:crypto.createHash('sha256').update(cleanImage).digest('hex'),
        proof_mime_type:    imgType.mime,
        proof_submitted_at: new Date().toISOString(),
        review_reason:      null,
        late_submission:    lateSubmission,
      })
      .eq('id', purchase.id).eq('status',purchase.status)
      .select().maybeSingle();

    if (updErr || !updated) {
      // Avoid deleting a stored receipt if the result of a remote commit is unknown.
      if(!updErr || ['23505','P0001'].includes(updErr.code))
        await supabase.storage.from('payment-proofs').remove([storagePath]);
      return res.status(409).json({error:'Order changed or seats or discount unavailable. Refresh before retrying. If paid, contact support with your reference.'});
    }

    await notifyOrder(updated);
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

// POST /api/payments/direct-transfer/:id/cancel — allow buyer to cancel unpaid reservation & free seats immediately
router.post('/direct-transfer/:id/cancel', lookupLimiter, async (req, res) => {
  try {
    const token = String(req.body?.accessToken || '').trim();
    if (!token) return res.status(403).json({ error: 'Private access token required' });

    const { data: purchase, error: pErr } = await supabase
      .from('purchases')
      .select('id, status, access_token')
      .eq('id', req.params.id)
      .single();

    if (pErr || !purchase) return res.status(404).json({ error: 'Booking not found' });
    if (purchase.access_token !== token) return res.status(403).json({ error: 'Invalid access token for this booking' });
    if (!['awaiting_transfer', 'correction_requested'].includes(purchase.status)) {
      return res.status(409).json({ error: 'Only unpaid or correction-pending reservations can be cancelled.' });
    }

    const { data: updated, error: updErr } = await supabase
      .from('purchases')
      .update({ status: 'expired', review_reason: 'Cancelled by buyer' })
      .eq('id', purchase.id)
      .eq('status', purchase.status)
      .select('id, status')
      .maybeSingle();

    if (updErr || !updated) {
      return res.status(409).json({ error: 'Reservation status changed. Refresh and check again.' });
    }
    res.json({ ok: true, purchaseId: updated.id, status: updated.status });
  } catch (err) {
    console.error('Cancel reservation error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/payments/order/:id — private order tracking (requires token)
router.get('/order/:id', lookupLimiter, async (req, res) => {
  try {
    res.set('Cache-Control','no-store');
    const token = String(req.headers.authorization || '').replace(/^Bearer /,'').trim();

    const { data: purchase, error } = await supabase
      .from('purchases')
      .select('*, events(name, date, venue), tickets(id, seat_number, buyer_name, dynamic_qr, qr_code, scanned, voided)')
      .eq('id', req.params.id)
      .single();

    if (error || !purchase) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const tokenOk = Boolean(
      token && purchase.access_token &&
      crypto.timingSafeEqual(crypto.createHash('sha256').update(token).digest(), crypto.createHash('sha256').update(String(purchase.access_token)).digest())
    );
    if (!tokenOk) {
      return res.status(403).json({ error: 'Private order token is required' });
    }

    if (['awaiting_transfer','correction_requested'].includes(purchase.status) && Date.parse(purchase.hold_expires_at)<=Date.now()) {
      await expireUnpaidHolds();
      const {data:current,error:readError}=await supabase.from('purchases').select('status').eq('id',purchase.id).single();
      if(readError) throw readError;
      if(current.status==='expired') purchase.status='expired';
    }
    res.json({
      purchaseId:     purchase.id,
      transferRef:    purchase.transfer_ref,
      status:         purchase.status,
      buyerName:      purchase.buyer_name,
      buyerEmail:     purchase.buyer_email,
      emailStatus:    purchase.email_status,
      quantity:       purchase.quantity,
      totalAmount:    purchase.total_amount,
      holdExpiresAt:  purchase.hold_expires_at,
      transactionRef: purchase.transaction_ref,
      submittedAt:    purchase.proof_submitted_at,
      reviewReason:   purchase.review_reason,
      lateSubmission: purchase.late_submission,
      instructions:   purchase.transfer_instructions_snapshot,
      event:          purchase.events,
      tickets:        purchase.status === 'completed' ? (purchase.tickets || []).map(
        ({live_qr_hash,live_qr_expires_at,qr_code,...ticket})=>ticket.dynamic_qr?ticket:{...ticket,qr_code}) : [],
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
      .select('id, transfer_ref, access_token, buyer_email, event_id')
      .eq('buyer_email', email);

    if (error) throw error;

    const match = (candidates || []).find(p =>
      p.id.toLowerCase() === orderRef.toLowerCase() ||
      p.id.slice(-10).toLowerCase() === orderRef.toLowerCase() ||
      (p.transfer_ref && p.transfer_ref.toLowerCase() === orderRef.toLowerCase())
    );

    if (match?.access_token) {
      const base = process.env.CLIENT_URL || 'http://localhost:5173';
      const url = new URL('/events/'+match.event_id,base);
      url.hash = new URLSearchParams({order:match.id,token:match.access_token}).toString();
      try {
        await require('../services/emailService').sendOrderLink(match.buyer_email,url.href);
      } catch { console.error('Order recovery delivery failed'); }
    }
    res.set('Cache-Control','no-store').json({message:'If the details match, a private link will arrive by email. Check spam or contact support if it does not arrive.'});
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// GET /api/payments/session/:id — used by PaymentSuccess page
router.get('/session/:id', async (req, res) => {
  if(process.env.ENABLE_LEGACY_GATEWAY!=='true') return res.sendStatus(404);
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

      amount:        purchase.total_amount,
      metadata: {
        purchaseId: purchase.id,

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
  if (process.env.ENABLE_LEGACY_GATEWAY !== 'true') return res.sendStatus(404);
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
