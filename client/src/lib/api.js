import { getUtmSource } from './analytics'

// VITE_USE_SAME_ORIGIN_API is enabled only for the Vercel review preview.
// Production continues to use its existing VITE_API_URL configuration.
const useSameOriginApi = import.meta.env.VITE_USE_SAME_ORIGIN_API === 'true'
const apiOrigin = useSameOriginApi ? '' : (import.meta.env.VITE_API_URL || '')
const BASE = `${apiOrigin}/api`
const previewReadOnly = import.meta.env.VITE_PREVIEW_READ_ONLY === 'true'

// ── Generic fetch helper ─────────────────────────────────────
async function request(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase()
  if (previewReadOnly && method !== 'GET') {
    throw new Error('This review preview is read-only. Purchase requests are disabled.')
  }

  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options.headers },
    ...options
  })

  const data = await res.json()

  if (!res.ok) {
    throw new Error(data.error || `Request failed: ${res.status}`)
  }

  return data
}

// ============================================================
// EVENTS
// ============================================================

// Build clean URL slug for an event
export function getEventSlug(ev) {
  if (!ev) return ''
  if (ev.slug) return ev.slug
  const s = String(ev.name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return s || ev.id
}

// Get all active events (with seat categories)
export async function getEvents() {
  return request('/events')
}

// Get single event by ID
export async function getEvent(id) {
  const unlock = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('unlock') : ''
  const qs = unlock ? `?unlock=${encodeURIComponent(unlock)}` : ''
  return request(`/events/${id}${qs}`)
}

// ============================================================
// PORTFOLIO
// ============================================================

export async function getPortfolio() {
  return request('/portfolio')
}

// ============================================================
// PAYMENTS
// ============================================================

// Create Stripe checkout session
// Returns { sessionId, url }
export async function createCheckout({
  eventId,
  categoryId,
  quantity, expectedSubtotal, expectedFee,
  buyerName,
  buyerEmail,
  buyerPhone,
  ticketNames
}) {
  return request('/payments/create-checkout', {
    method: 'POST',
    body: JSON.stringify({
      eventId,
      categoryId,
      quantity, expectedSubtotal, expectedFee,
      buyerName,
      buyerEmail,
      buyerPhone,
      ticketNames
    })
  })
}

// Create a WhatsApp-based manual order (no online payment)
// Returns { purchaseId, totalAmount }
export async function createWhatsappOrder({
  eventId,
  categoryId,
  quantity, expectedSubtotal, expectedFee,
  buyerName,
  buyerEmail,
  buyerPhone,
  ticketNames,
  promoCode
}) {
  return request('/payments/create-whatsapp-order', {
    method: 'POST',
    body: JSON.stringify({
      eventId,
      categoryId,
      quantity, expectedSubtotal, expectedFee,
      buyerName,
      buyerEmail,
      buyerPhone,
      ticketNames,
      promoCode,
      utmSource: getUtmSource()
    })
  })
}

// Verify payment session on success page
export async function getPaymentSession(sessionId) {
  return request(`/payments/session/${sessionId}`)
}

// Direct Transfer checkout APIs
export async function reserveDirectTransfer({
  eventId,
  categoryId,
  quantity, expectedSubtotal, expectedFee,
  buyerName,
  buyerEmail,
  buyerPhone,
  ticketNames,
  promoCode,
}) {
  return request('/payments/direct-transfer/reserve', {
    method: 'POST',
    body: JSON.stringify({
      eventId,
      categoryId,
      quantity, expectedSubtotal, expectedFee,
      buyerName,
      buyerEmail,
      buyerPhone,
      ticketNames,
      promoCode,
      utmSource: getUtmSource(),
    }),
  })
}

export async function validatePromoCode({ eventId, categoryId, quantity, code }) {
  return request('/payments/validate-promo', {
    method: 'POST',
    body: JSON.stringify({ eventId, categoryId, quantity, code }),
  })
}

export async function joinEventWaitlist({ eventId, categoryId, name, email, phone }) {
  return request(`/events/${eventId}/waitlist`, {
    method: 'POST',
    body: JSON.stringify({ categoryId, name, email, phone }),
  })
}

export async function claimFreeOrder({
  eventId,
  categoryId,
  quantity, expectedSubtotal, expectedFee,
  buyerName,
  buyerEmail,
  buyerPhone,
  ticketNames,
  promoCode,
}) {
  return request('/payments/claim-free', {
    method: 'POST',
    body: JSON.stringify({
      eventId,
      categoryId,
      quantity, expectedSubtotal, expectedFee,
      buyerName,
      buyerEmail,
      buyerPhone,
      ticketNames,
      promoCode,
      utmSource: getUtmSource(),
    }),
  })
}

export async function submitDirectTransferProof({ purchaseId, accessToken, transactionRef, file }) {
  if (previewReadOnly) {
    throw new Error('This review preview is read-only. Purchase requests are disabled.')
  }
  const fd = new FormData()
  fd.append('accessToken', accessToken)
  fd.append('transactionRef', transactionRef)
  fd.append('screenshot', file)

  const res = await fetch(`${BASE}/payments/direct-transfer/${purchaseId}/proof`, {
    method: 'POST',
    body: fd,
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(data.error || `Request failed: ${res.status}`)
  }
  return data
}

export async function getPrivateOrder({ purchaseId, token }) {
  return request('/payments/order/'+encodeURIComponent(purchaseId),{headers:{Authorization:'Bearer '+token},cache:'no-store'})
}

export async function lookupPrivateOrder({ orderRef, email }) {
  return request('/payments/order/lookup', {
    method: 'POST',
    body: JSON.stringify({ orderRef, email }),
  })
}

export async function cancelDirectTransfer({ purchaseId, accessToken }) {
  return request(`/payments/direct-transfer/${encodeURIComponent(purchaseId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ accessToken }),
  })
}

// ============================================================
// TICKETS
// ============================================================

// Get tickets for a purchase (used on success page)
export async function getTicketsByPurchase(purchaseId) {
  return request(`/tickets/purchase/${purchaseId}`)
}

// ============================================================
// FEES
// ============================================================
export const DEFAULT_SERVICE_FEE = 220

export function getFeesTotal(serviceFee = DEFAULT_SERVICE_FEE, quantity = 1) {
  const configuredFee = serviceFee == null ? NaN : Number(serviceFee)
  const feePerCategoryUnit = Number.isFinite(configuredFee) && configuredFee >= 0
    ? configuredFee
    : DEFAULT_SERVICE_FEE
  return Math.round(feePerCategoryUnit * Number(quantity)*100)/100
}

export function computeDiscountAmount(subtotal, discounts = [], event = null, quantity = 1) {
  let amount = (discounts || []).reduce((sum, d) => {
    const val = Number(d.value) || 0
    return sum + (d.type === 'percent' ? (subtotal * val / 100) : val)
  }, 0)
  const gMin = Number(event?.group_min_qty || 0)
  const gPct = Number(event?.group_discount_percent || 0)
  if (gMin >= 2 && gPct > 0 && gPct <= 100 && Number(quantity || 1) >= gMin) {
    amount += Math.round((subtotal * gPct) / 100)
  }
  return Math.min(amount, subtotal)
}

export function getOrderTotals(price, quantity, discounts = [], serviceFee = DEFAULT_SERVICE_FEE, quotedSubtotal, event = null) {
  const subtotal = quotedSubtotal ?? Number(price) * quantity
  const discountAmount = computeDiscountAmount(subtotal, discounts, event, quantity)
  const fees = getFeesTotal(serviceFee, quantity)
  const total = Math.max(subtotal - discountAmount, 0) + fees
  return { subtotal, discountAmount, fees, total }
}

export function getOrderTotal(price, quantity, discounts = [], serviceFee = DEFAULT_SERVICE_FEE) {
  return getOrderTotals(price, quantity, discounts, serviceFee).total
}
