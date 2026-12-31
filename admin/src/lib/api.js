const BASE = (import.meta.env.VITE_API_URL || '') + '/api/admin'

// ── short-lived opaque session token (never stores raw admin/scanner secret key) ──
export function getStoredKey()  { return sessionStorage.getItem('ft_session_token') || '' }
export function getStoredRole() { return sessionStorage.getItem('ft_session_role') || '' }
export function getStoredLoginAt() {
  const v = sessionStorage.getItem('ft_session_login_at')
  return v ? Number(v) : null
}

export function setStoredSession({ sessionToken, role, loginAt = Date.now() }) {
  sessionStorage.setItem('ft_session_token', sessionToken)
  sessionStorage.setItem('ft_session_role', role)
  sessionStorage.setItem('ft_session_login_at', String(loginAt))
  // Clean up any legacy raw keys from localStorage
  localStorage.removeItem('admin_key')
  localStorage.removeItem('admin_role')
  localStorage.removeItem('admin_login_at')
}

export function setStoredKey(key)   { sessionStorage.setItem('ft_session_token', key) }
export function setStoredRole(role) { sessionStorage.setItem('ft_session_role', role) }
export function setStoredLoginAt(ts = Date.now()) {
  sessionStorage.setItem('ft_session_login_at', String(ts))
}

export function clearStoredKey() {
  const token = getStoredKey()
  sessionStorage.removeItem('ft_session_token')
  sessionStorage.removeItem('ft_session_role')
  sessionStorage.removeItem('ft_session_login_at')
  localStorage.removeItem('admin_key')
  localStorage.removeItem('admin_role')
  localStorage.removeItem('admin_login_at')
  if (token) {
    fetch(`${BASE}/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {})
  }
}

// ── generic fetch helper ─────────────────────────────────────
async function request(path, options = {}, useAdminBase = true) {
  const base = useAdminBase ? BASE : (import.meta.env.VITE_API_URL || '') + '/api'
  const token = getStoredKey()
  const res  = await fetch(`${base}${path}`, {
    // Required for HttpOnly cookie & Vercel-authenticated cross-origin Preview API requests.
    credentials: 'include',
    headers: {
      'Content-Type':  'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
    ...options,
  })

  const data = await res.json()

  if (!res.ok) {
    if (res.status === 401) {
      sessionStorage.removeItem('ft_session_token')
      sessionStorage.removeItem('ft_session_role')
      sessionStorage.removeItem('ft_session_login_at')
    }
    throw new Error(data.error || `Request failed: ${res.status}`)
  }

  return data
}

// ============================================================
// AUTH
// ============================================================

export async function loginAdminKey(key,code='') {
  const res = await fetch(`${BASE}/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key,code }),
  })
  const data=await res.json()
  if (!res.ok) throw Error(data.error || 'Sign-in failed')
  return data
}

export async function verifyAdminKey(key) {
  const session = await loginAdminKey(key)
  return Boolean(session?.sessionToken)
}

export async function getMe() {
  return request('/me')
}

// ============================================================
// ACCESS KEYS & AUDIT LOGS
// ============================================================

export async function getAccessKeys() {
  return request('/keys')
}

export async function createAccessKey(payload) {
  return request('/keys', {
    method: 'POST',
    body:   JSON.stringify(payload),
  })
}

export async function revokeAccessKey(id) {
  return request(`/keys/${id}/revoke`, { method: 'PATCH' })
}

export async function getAuditLogs() {
  return request('/audit-logs')
}

// ============================================================
// VENUE GATE (EVENT-WISE OFFLINE HANDOVER & REPORTS)
// ============================================================

export async function getVenueEvents() {
  return request('/venue/events')
}

export async function startVenueHandover(eventId, fingerprint) {
  return request('/venue/start', {
    method: 'POST',
    body:   JSON.stringify({ eventId, fingerprint }),
  })
}

export async function getVenueEventReport(eventId) {
  return request(`/venue/report/${eventId}`)
}

// ============================================================
// DASHBOARD
// ============================================================

export async function getDashboard(eventId, range = 'all') {
  const params = new URLSearchParams()
  if (eventId) params.set('eventId', eventId)
  if (range && range !== 'all') params.set('range', range)
  const qs = params.toString() ? `?${params.toString()}` : ''
  return request(`/dashboard${qs}`)
}

export async function retryFailedAlerts() {
  return request('/alerts/retry', { method: 'POST' })
}

export async function getWaitlistReady() {
  return request('/waitlist-ready')
}

export async function updatePurchaseEmail(id, email) {
  return request(`/purchases/${id}/email`, {
    method: 'PATCH',
    body: JSON.stringify({ email }),
  })
}

export async function updateTicketRefund(ticketId, refundStatus, refundRef = '') {
  return request(`/tickets/${ticketId}/refund`, {
    method: 'PATCH',
    body: JSON.stringify({ refundStatus, refundRef }),
  })
}

export async function sendEventRecap(eventId) {
  return request(`/events/${eventId}/send-recap`, { method: 'POST' })
}

export async function promoteEvent(eventId) {
  return request(`/events/${eventId}/promote`, { method: 'POST' })
}

export async function remindIncompleteOrders(eventId = null) {
  return request('/purchases/remind-incomplete', {
    method: 'POST',
    body: JSON.stringify({ eventId, includeReminded: true }),
  })
}

export async function previewCampaign({ eventId, audience, sourceEventId = '', includeReminded = true }) {
  const qs = new URLSearchParams({
    eventId,
    audience,
    includeReminded: String(includeReminded),
  })
  if (sourceEventId) qs.set('sourceEventId', sourceEventId)
  return request(`/campaigns/preview?${qs.toString()}`)
}

export async function sendCampaign(payload) {
  return request('/campaigns/send', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function runMaintenanceCleanup() {
  return request('/maintenance/cleanup', { method: 'POST' })
}

export async function getStorageHealth() {
  return request('/storage-health')
}

export async function purgeOldProofs() {
  return request('/maintenance/purge-proofs', { method: 'POST' })
}

export async function blockBuyer(identifier, reason = 'Repeated invalid payment proof') {
  return request('/blocklist', {
    method: 'POST',
    body: JSON.stringify({ identifier, reason }),
  })
}

export async function getBlocklist() {
  return request('/blocklist')
}

export async function unblockBuyer(id) {
  return request(`/blocklist/${id}`, { method: 'DELETE' })
}

export async function downloadEventSnapshot(eventId, slug = 'event') {
  const token = getStoredKey()
  const res = await fetch(`${BASE}/events/${eventId}/snapshot`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) throw new Error('Snapshot export failed')
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `FT-snapshot-${slug}.json`
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export async function gateSearchTickets(q, eventId = '') {
  const params = new URLSearchParams({ q })
  if (eventId) params.set('eventId', eventId)
  const token = getStoredKey()
  const res = await fetch(`${ROOT_API}/tickets/gate-search?${params.toString()}`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Search failed')
  return data.tickets || []
}

export async function getGateCount(eventId = '') {
  const qs = eventId ? `?eventId=${encodeURIComponent(eventId)}` : ''
  const token = getStoredKey()
  const res = await fetch(`${ROOT_API}/tickets/gate-count${qs}`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) throw new Error('Gate count unavailable')
  return res.json()
}

// ============================================================
// EVENTS
// ============================================================

export async function getAdminEvents() {
  return request('/events')
}

export async function createEvent(payload) {
  return request('/events', {
    method: 'POST',
    body:   JSON.stringify(payload),
  })
}

export async function updateEvent(id, payload) {
  return request(`/events/${id}`, {
    method: 'PUT',
    body:   JSON.stringify(payload),
  })
}

export async function toggleEvent(id) {
  return request(`/events/${id}/toggle`, { method: 'PATCH' })
}

export async function deleteEvent(id, confirmationName) {
  return request(`/events/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ confirmationName }),
  })
}

export async function duplicateEvent(id) {
  return request(`/events/${id}/duplicate`, { method: 'POST' })
}

export async function deleteCategory(eventId, catId) {
  return request(`/events/${eventId}/categories/${catId}`, { method: 'DELETE' })
}

// ============================================================
// PURCHASES
// ============================================================

export async function getPurchases(eventId) {
  const qs = eventId ? `?eventId=${eventId}` : ''
  return request(`/purchases${qs}`)
}

export async function createManualSale(payload) {
  return request('/purchases/manual', {
    method: 'POST',
    body:   JSON.stringify(payload),
  })
}

export async function downloadSeparatePurchasePdfs(purchaseId, label) {
  const url = `${BASE}/purchases/${purchaseId}/separate-pdfs`
  const res = await fetch(url, {
    credentials: 'include',
    headers: { Authorization: `Bearer ${getStoredKey()}` },
  })
  if (!res.ok) {
    let errMsg = `HTTP ${res.status}`
    try { const j = await res.json(); errMsg = j.error || errMsg } catch (_) {}
    throw new Error(errMsg)
  }
  const blob    = await res.blob()
  const blobUrl = URL.createObjectURL(blob)
  const safe    = (label || purchaseId.slice(-8)).replace(/[^a-zA-Z0-9_-]/g, '_')
  return { blobUrl, filename: `tickets-${safe}.zip` }
}

export const retryOrderAlert=id=>request('/purchases/'+id+'/retry-alert',{method:'POST'})
export async function verifyWhatsappPurchase(id,body) {
  const response=await fetch(BASE+'/purchases/'+id+'/verify-whatsapp',{
    method:'PATCH',credentials:'include',headers:{Authorization:'Bearer '+getStoredKey()},body
  })
  const result=await response.json()
  if(!response.ok) throw Error(result.error || 'Payment verification failed')
  return result
}

export async function deletePendingPurchase(id) {
  return request(`/purchases/${id}`, { method: 'DELETE' })
}

export async function resendTicketEmail(id) {
  return request(`/purchases/${id}/resend-email`, { method: 'POST' })
}

export async function voidETicket(ticketId, releaseSeat = false, allowScanned = false) {
  return request(`/tickets/${ticketId}/void`, {
    method: 'PATCH',
    body:   JSON.stringify({ releaseSeat, allowScanned }),
  })
}

export async function updateTicketAttendee(ticketId, buyerName) {
  return request(`/tickets/${ticketId}/attendee`, {
    method: 'PATCH',
    body:   JSON.stringify({ buyerName }),
  })
}

export async function getEventPromos(eventId) {
  return request(`/events/${eventId}/promos`)
}

export async function createEventPromo(eventId, payload) {
  return request(`/events/${eventId}/promos`, {
    method: 'POST',
    body:   JSON.stringify(payload),
  })
}

export async function toggleEventPromo(promoId) {
  return request(`/promos/${promoId}/toggle`, { method: 'PATCH' })
}

export async function deleteEventPromo(promoId) {
  return request(`/promos/${promoId}`, { method: 'DELETE' })
}

export async function getEventWaitlist(eventId) {
  return request(`/events/${eventId}/waitlist`)
}

export async function notifyEventWaitlist(eventId) {
  return request(`/events/${eventId}/waitlist/notify`, { method: 'POST' })
}

export async function uploadEventArtwork(file) {
  const token = getStoredKey()
  const fd = new FormData()
  fd.append('artwork', file)
  const res = await fetch(`${BASE}/events/artwork`, {
    method:      'POST',
    credentials: 'include',
    headers:     token ? { Authorization: `Bearer ${token}` } : {},
    body:        fd,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || `Artwork upload failed: ${res.status}`)
  return data
}

export async function reviewPurchase(purchaseId, { action, reason = '',bankChecked=false }) {
  return request(`/purchases/${purchaseId}/review`, {
    method: 'POST',
    body:   JSON.stringify({ action, reason,bankChecked }),
  })
}

export async function fetchPurchaseProofBlob(purchaseId) {
  const token = getStoredKey()
  const res = await fetch(`${BASE}/purchases/${purchaseId}/proof`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) {
    let errMsg = `HTTP ${res.status}`
    try { const j = await res.json(); errMsg = j.error || errMsg } catch (_) {}
    throw new Error(errMsg)
  }
  const blob = await res.blob()
  return URL.createObjectURL(blob)
}

// ============================================================
// PORTFOLIO
// ============================================================

export async function getAdminPortfolio() {
  return request('/portfolio')
}

export async function createPortfolioItem(payload) {
  return request('/portfolio', {
    method: 'POST',
    body:   JSON.stringify(payload),
  })
}

export async function updatePortfolioItem(id, payload) {
  return request(`/portfolio/${id}`, {
    method: 'PUT',
    body:   JSON.stringify(payload),
  })
}

export async function deletePortfolioItem(id) {
  return request(`/portfolio/${id}`, { method: 'DELETE' })
}

export async function reorderPortfolioItems(orderedIds) {
  return request('/portfolio/order', {
    method: 'PUT',
    body: JSON.stringify({ orderedIds }),
  })
}

// ============================================================
// TICKET VERIFY  (not under /admin prefix)
// ============================================================

export async function verifyTicket(qrCode, eventId = '', manual = false) {
  return request('/tickets/verify', {
    method: 'POST',
    body: JSON.stringify({qrCode,eventId,manual}),
  }, false)
}

export async function getScannedReport(eventId) {
  const qs = eventId ? `?eventId=${eventId}` : ''
  return request(`/tickets/scanned-report${qs}`)
}

// ============================================================
// PHYSICAL TICKETS
// ============================================================

const PT_BASE = (import.meta.env.VITE_API_URL || '') + '/api/admin/physical-tickets'

async function ptRequest(path, options = {}) {
  // Destructure headers out so ...rest doesn't overwrite our merged headers below
  const { headers: extraHeaders, ...rest } = options
  const res = await fetch(`${PT_BASE}${path}`, {
    credentials: 'include',
    ...rest,
    headers: {
      ...(getStoredKey() ? { Authorization: `Bearer ${getStoredKey()}` } : {}),
      ...(extraHeaders || {}),
    },
  })
  const contentType = res.headers.get('content-type') || ''
  const data = contentType.includes('application/json') ? await res.json() : await res.text()
  if (!res.ok) throw new Error((typeof data === 'object' ? data.error : data) || `Request failed: ${res.status}`)
  return data
}

export async function getPhysicalTicketStats() {
  return ptRequest('/stats')
}

export async function getPhysicalBatches() {
  return ptRequest('/batches')
}

/**
 * Creates a new batch. Sends multipart/form-data so the server
 * receives the optional template image file.
 *
 * @param {FormData} formData  - Must include eventId, categoryId, quantity,
 *                               startSerial, and optionally a "template" file.
 */
export async function createPhysicalBatch(formData) {
  // Note: do NOT set Content-Type — browser sets it with boundary automatically
  return ptRequest('/batches', {
    method: 'POST',
    body:   formData,
  })
}

export async function getPhysicalBatchPdfUrl(batchId, batchRef, layout = {}) {
  // Use authenticated fetch — PT_BASE may be a relative URL so we cannot use
  // direct browser navigation (relative <a href> would hit the admin server, not backend).
  // Blob URLs are always same-origin so a.click(download) is never popup-blocked.
  const qs = new URLSearchParams()
  if (layout.qrX    != null) qs.set('qrX',     String(layout.qrX))
  if (layout.qrY    != null) qs.set('qrY',     String(layout.qrY))
  if (layout.qrSize != null) qs.set('qrSize',  String(layout.qrSize))
  if (layout.ticketW != null) qs.set('ticketW', String(layout.ticketW))
  if (layout.ticketH != null) qs.set('ticketH', String(layout.ticketH))
  const qsStr = qs.toString()
  const url = `${PT_BASE}/batches/${batchId}/pdf${qsStr ? `?${qsStr}` : ''}`
  const res = await fetch(url, {
    credentials: 'include',
    headers: { Authorization: `Bearer ${getStoredKey()}` },
  })
  if (!res.ok) {
    // Try to parse JSON error, fall back to status text
    let errMsg = `HTTP ${res.status}`
    try { const j = await res.json(); errMsg = j.error || errMsg } catch (_) {}
    throw new Error(errMsg)
  }
  const blob    = await res.blob()
  const blobUrl = URL.createObjectURL(blob)
  return { blobUrl, filename: `${batchRef || batchId}.pdf` }
}

export async function deletePhysicalBatch(batchId) {
  return ptRequest(`/batches/${batchId}`, { method: 'DELETE' })
}

export async function updatePhysicalBatch(batchId, payload) {
  return ptRequest(`/batches/${batchId}`, {
    method:  'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(payload),
  })
}

export async function getPhysicalTickets(params = {}) {
  const qs = new URLSearchParams()
  if (params.batchId) qs.set('batchId', params.batchId)
  if (params.status)  qs.set('status',  params.status)
  if (params.scanned !== undefined) qs.set('scanned', String(params.scanned))
  if (params.page)    qs.set('page',    String(params.page))
  if (params.limit)   qs.set('limit',   String(params.limit))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return ptRequest(`/tickets${suffix}`)
}

export async function activateSerialRange(payload) {
  return ptRequest('/tickets/activate', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(payload),
  })
}

export async function activatePhysicalBatches(batchIds, force = true) {
  return ptRequest('/tickets/activate-batches', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ batchIds, force }),
  })
}

export async function activateEventPhysicalTickets(eventId, force = true) {
  return ptRequest('/tickets/activate-event', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ eventId, force }),
  })
}

export async function voidSerialRange(payload) {
  return ptRequest('/tickets/void', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(payload),
  })
}

// ============================================================
// EVENT PASSES
// ============================================================

export async function generateEventPassFile(formData, downloadMode = 'combined') {
  const res = await fetch(`${BASE}/event-passes/pdf`, {
    method:      'POST',
    credentials: 'include',
    headers:     { 'x-admin-key': getStoredKey() },
    body:        formData,
  })
  if (!res.ok) {
    let errMsg = `HTTP ${res.status}`
    try { const j = await res.json(); errMsg = j.error || errMsg } catch (_) {}
    throw new Error(errMsg)
  }
  const blob    = await res.blob()
  const blobUrl = URL.createObjectURL(blob)
  const ext     = downloadMode === 'separate' && res.headers.get('content-type')?.includes('zip') ? 'zip' : 'pdf'
  return { blobUrl, filename: `event-passes-${Date.now()}.${ext}` }
}

// ============================================================
export const recordCollection=payload=>request('/collections',{method:'POST',body:JSON.stringify(payload)})
export async function closingPdf(eventId) {
  const response=await fetch(BASE+'/closing.pdf?format=json&eventId='+encodeURIComponent(eventId),{headers:{Authorization:'Bearer '+getStoredKey()}})
  if(!response.ok) throw Error('Report unavailable')
  const raw=atob((await response.json()).pdf)
  if(!raw.startsWith('%PDF-')) throw Error('Invalid report')
  return new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:'application/pdf'})
}

// PURCHASES — EXCEL EXPORT (SpreadsheetML — no external deps)
// ============================================================

/**
 * Generates a formatted Excel (.xls) file and triggers browser download.
 * Uses Office SpreadsheetML XML — opens natively in Excel with styling.
 * Called from Purchases.jsx "Export Excel" button.
 *
 * @param {Array}  purchases  - filtered purchases array from state
 * @param {string} eventName  - event name for the sheet title
 * @param {string} filename   - optional filename (default: ticket-sales-YYYY-MM-DD.xls)
 */
export function exportPurchasesCSV(purchases, eventName, filename, { clientMode = false } = {}) {
  const stamp = new Date().toISOString().split('T')[0]
  const title = eventName || 'All Events'

  const splitOrder = (p) => {
    const isCompleted = p.status === 'completed'
    const tList = p.tickets || []
    const totalCount = tList.length > 0 ? tList.length : Number(p.quantity || 1)
    const voidedCount = tList.filter(t => t.voided).length
    const activeCount = Math.max(0, totalCount - voidedCount)
    const gross = isCompleted ? Number(p.total_amount || 0) : 0
    const isFreeOrPr = gross === 0 || p.added_by === 'pr_comp'
    const feePerUnit = isFreeOrPr ? 0 : Number(p.fee_per_person ?? p.seat_categories?.service_fee ?? tList[0]?.seat_categories?.service_fee ?? 220)
    const grossFee = isFreeOrPr ? 0 : Math.min(gross, feePerUnit * totalCount)
    const grossTicket = Math.max(0, gross - grossFee)
    const netTicket = isCompleted && totalCount ? (p.netTicketSales ?? Math.round((grossTicket * activeCount) / totalCount)) : 0
    const netFee = isCompleted && totalCount ? (p.netServiceFee ?? Math.round((grossFee * activeCount) / totalCount)) : 0
    const netGross = netTicket + netFee
    const voidedAmt = clientMode ? Math.max(0, grossTicket - netTicket) : Math.max(0, gross - netGross)
    return { activeCount, grossTicket, grossFee, gross, netTicket, netFee, netGross, voidedAmt }
  }

  // ── Totals (completed orders only) ──────────────────────────
  const paid      = purchases.filter(p => p.status === 'completed')
  const totTix    = paid.reduce((s, p) => s + splitOrder(p).activeCount, 0)
  const buyers    = new Set(paid.map(p => p.buyer_email || p.buyer_name)).size
  const netTicketTotal = paid.reduce((s, p) => s + splitOrder(p).netTicket, 0)
  const netFeeTotal    = paid.reduce((s, p) => s + splitOrder(p).netFee, 0)
  const grossTotal     = paid.reduce((s, p) => s + splitOrder(p).gross, 0)
  const netGrossTotal  = netTicketTotal + netFeeTotal
  const voidsTotal     = clientMode
    ? paid.reduce((s, p) => s + splitOrder(p).voidedAmt, 0)
    : Math.max(0, grossTotal - netGrossTotal)

  // ── SpreadsheetML XML helpers ───────────────────────────────
  const cell = (value, type = 'String', styleId = '') => {
    const attr = styleId ? ` ss:StyleID="${styleId}"` : ''
    if (type === 'Number') {
      return `<Cell${attr}><Data ss:Type="Number">${Number(value) || 0}</Data></Cell>`
    }
    const v = String(value ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
    return `<Cell${attr}><Data ss:Type="String">${v}</Data></Cell>`
  }
  const row  = (...cells) => `<Row>${cells.join('')}</Row>`
  const emptyRow = (n = 1) => `<Row ss:Height="${n * 8}"></Row>`

  // ── Data rows ───────────────────────────────────────────────
  const dataRows = purchases.map(p => {
    const orderNo = p.transfer_ref || p.id?.slice(-8).toUpperCase() || ''
    const date    = p.created_at ? new Date(p.created_at).toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi', day:'2-digit', month:'short', year:'numeric' }) : ''
    const s       = splitOrder(p)
    const seats   = (p.tickets || []).map(t => t.voided ? `${t.seat_number} (VOID)` : t.seat_number).filter(Boolean).join(', ')
    if (clientMode) {
      return row(
        cell(orderNo,               'String', 'data'),
        cell(date,                  'String', 'data'),
        cell(p.buyer_name  || '',   'String', 'data'),
        cell(p.buyer_phone || '',   'String', 'data'),
        cell(p.events?.name || '',  'String', 'data'),
        cell(p.seat_categories?.name || '', 'String', 'data'),
        cell(p.status       || '',  'String', 'data'),
        cell(s.activeCount,         'Number', 'num'),
        cell(s.grossTicket,         'Number', 'num'),
        cell(s.voidedAmt,           'Number', 'num'),
        cell(s.netTicket,           'Number', 'numBold'),
        cell(seats,                 'String', 'data'),
      )
    }
    return row(
      cell(orderNo,               'String', 'data'),
      cell(date,                  'String', 'data'),
      cell(p.buyer_name  || '',   'String', 'data'),
      cell(p.buyer_email || '',   'String', 'data'),
      cell(p.buyer_phone || '',   'String', 'data'),
      cell(p.events?.name || '',  'String', 'data'),
      cell(p.status       || '',  'String', 'data'),
      cell(s.activeCount,         'Number', 'num'),
      cell(s.netTicket,           'Number', 'num'),
      cell(s.netFee,              'Number', 'num'),
      cell(s.gross,               'Number', 'num'),
      cell(s.voidedAmt,           'Number', 'num'),
      cell(s.netGross,            'Number', 'numBold'),
      cell(seats,                 'String', 'data'),
    )
  }).join('\n')

  // ── Full XML ────────────────────────────────────────────────
  const colDefs = clientMode
    ? `<Column ss:Width="90"/><Column ss:Width="80"/><Column ss:Width="130"/><Column ss:Width="100"/><Column ss:Width="140"/><Column ss:Width="100"/><Column ss:Width="85"/><Column ss:Width="55"/><Column ss:Width="110"/><Column ss:Width="85"/><Column ss:Width="115"/><Column ss:Width="130"/>`
    : `<Column ss:Width="90"/><Column ss:Width="80"/><Column ss:Width="130"/><Column ss:Width="160"/><Column ss:Width="100"/><Column ss:Width="140"/><Column ss:Width="85"/><Column ss:Width="55"/><Column ss:Width="110"/><Column ss:Width="95"/><Column ss:Width="90"/><Column ss:Width="85"/><Column ss:Width="100"/><Column ss:Width="130"/>`

  const summaryBlock = clientMode
    ? `${row(cell('ACTIVE TICKETS','String','statLabel'), cell('UNIQUE BUYERS','String','statLabel'), cell('GROSS TICKET SALES (EXCL. FEE)','String','statLabel'), cell('VOIDED / TRIAL (PKR)','String','statLabel'), cell('NET CLIENT SETTLEMENT (PKR)','String','statLabel'))}
       ${row(cell(totTix,'Number','statVal'), cell(buyers,'Number','statVal'), cell(netTicketTotal + voidsTotal,'Number','statVal'), cell(voidsTotal,'Number','statVal'), cell(netTicketTotal,'Number','statGold'))}`
    : `${row(cell('ACTIVE TICKETS','String','statLabel'), cell('UNIQUE BUYERS','String','statLabel'), cell('TICKET SALES (EXCL. FEE)','String','statLabel'), cell('SERVICE FEES (PKR)','String','statLabel'), cell('VOIDED / TRIAL (PKR)','String','statLabel'), cell('NET GROSS (PKR)','String','statLabel'))}
       ${row(cell(totTix,'Number','statVal'), cell(buyers,'Number','statVal'), cell(netTicketTotal,'Number','statVal'), cell(netFeeTotal,'Number','statVal'), cell(voidsTotal,'Number','statVal'), cell(netGrossTotal,'Number','statGold'))}`

  const headerRow = clientMode
    ? row(cell('Order No','String','hdr'), cell('Date','String','hdr'), cell('Buyer Name','String','hdr'), cell('Phone','String','hdr'), cell('Event','String','hdr'), cell('Category','String','hdr'), cell('Status','String','hdr'), cell('Tickets','String','hdr'), cell('Ticket Value (Excl. Fee)','String','hdr'), cell('Voided / Trial','String','hdr'), cell('Net Ticket Sales (PKR)','String','hdr'), cell('Seats','String','hdr'))
    : row(cell('Order No','String','hdr'), cell('Date','String','hdr'), cell('Buyer Name','String','hdr'), cell('Email','String','hdr'), cell('Phone','String','hdr'), cell('Event','String','hdr'), cell('Status','String','hdr'), cell('Tickets','String','hdr'), cell('Ticket Sales (Excl. Fee)','String','hdr'), cell('Service Fee (PKR)','String','hdr'), cell('Gross (PKR)','String','hdr'), cell('Voided / Trial','String','hdr'), cell('Net Gross (PKR)','String','hdr'), cell('Seats','String','hdr'))

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:html="http://www.w3.org/TR/REC-html40">
<Styles>
  <Style ss:ID="title"><Alignment ss:Horizontal="Left"/><Font ss:Bold="1" ss:Size="14" ss:Color="#FFD600"/><Interior ss:Color="#0a0a0a" ss:Pattern="Solid"/></Style>
  <Style ss:ID="subTitle"><Font ss:Size="10" ss:Color="#9ca3af"/><Interior ss:Color="#0a0a0a" ss:Pattern="Solid"/></Style>
  <Style ss:ID="statLabel"><Font ss:Bold="1" ss:Size="9" ss:Color="#6b7280"/><Interior ss:Color="#1a1a1a" ss:Pattern="Solid"/></Style>
  <Style ss:ID="statVal"><Font ss:Bold="1" ss:Size="13" ss:Color="#ffffff"/><Interior ss:Color="#1a1a1a" ss:Pattern="Solid"/><NumberFormat ss:Format="#,##0"/></Style>
  <Style ss:ID="statGold"><Font ss:Bold="1" ss:Size="13" ss:Color="#FFD600"/><Interior ss:Color="#1a1a1a" ss:Pattern="Solid"/><NumberFormat ss:Format="#,##0"/></Style>
  <Style ss:ID="hdr"><Alignment ss:Horizontal="Center"/><Font ss:Bold="1" ss:Size="10" ss:Color="#FFD600"/><Interior ss:Color="#0a0a0a" ss:Pattern="Solid"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#FFD600"/></Borders></Style>
  <Style ss:ID="data"><Font ss:Size="10" ss:Color="#1a1a1a"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#e5e7eb"/></Borders></Style>
  <Style ss:ID="num"><Alignment ss:Horizontal="Right"/><Font ss:Size="10"/><NumberFormat ss:Format="#,##0"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#e5e7eb"/></Borders></Style>
  <Style ss:ID="numBold"><Alignment ss:Horizontal="Right"/><Font ss:Bold="1" ss:Size="10"/><NumberFormat ss:Format="#,##0"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#e5e7eb"/></Borders></Style>
</Styles>
<Worksheet ss:Name="${clientMode ? 'Client Settlement' : 'Sales Report'}">
<Table ss:DefaultColumnWidth="90">
  ${colDefs}
  ${row(cell('FAISALABAD TIMES', 'String', 'title'))}
  ${row(cell(`${clientMode ? 'Client Settlement Report (Service Fees Excluded)' : 'Full E-Ticket Financial Report'} — ${title}`, 'String', 'subTitle'))}
  ${row(cell(`Generated: ${stamp} · ${purchases.length} orders`, 'String', 'subTitle'))}
  ${emptyRow(1)}
  ${summaryBlock}
  ${emptyRow(1)}
  ${headerRow}
  ${dataRows}
</Table>
</Worksheet>
</Workbook>`

  // ── Trigger download ────────────────────────────────────────
  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' })
  const url  = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href     = url
  link.download = filename || `${clientMode ? 'client-settlement' : 'ticket-sales'}-${stamp}.xls`
  document.body.appendChild(link); link.click(); document.body.removeChild(link)
  URL.revokeObjectURL(url)
}


export const listSessions = () => request('/sessions')
export const endSession = id => request('/sessions/'+id+'/revoke',{method:'PATCH'})

export const getAlertSettings=()=>request('/alerts')
export const setAlertSettings=subscription=>request('/alerts',{method:'PUT',body:JSON.stringify({subscription})})
export const orderNotes = id => request('/purchases/'+id+'/notes')
export const addOrderNote = (id,body) => request('/purchases/'+id+'/notes',{method:'POST',body:JSON.stringify({body})})
export const customerHistory = id => request('/purchases/'+id+'/history')
export const undoApproval = (id,reviewedAt,reason) => request('/purchases/'+id+'/undo-approval',{method:'POST',body:JSON.stringify({reason,reviewedAt})})
export const eventChecks = id => request('/events/'+id+'/checklist')
export const setEventCheck = (id,item,done) => request('/events/'+id+'/checklist',{method:'PUT',body:JSON.stringify({item,done})})
