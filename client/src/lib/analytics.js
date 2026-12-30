const GA_ID = (import.meta.env.VITE_GA_MEASUREMENT_ID || '').trim()

let initialized = false

export function initAnalytics() {
  if (initialized || !GA_ID || typeof window === 'undefined') return
  initialized = true

  window.dataLayer = window.dataLayer || []
  window.gtag = function gtag() {
    window.dataLayer.push(arguments)
  }

  window.gtag('js', new Date())
  // Disable automatic page_view so we can strip private ?order=&token= and #access= values
  window.gtag('config', GA_ID, {
    send_page_view: false,
    anonymize_ip: true,
  })

  const script = document.createElement('script')
  script.async = true
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`
  document.head.appendChild(script)
}

export function trackPageView(pathname) {
  if (!GA_ID || typeof window === 'undefined' || typeof window.gtag !== 'function') return
  const cleanPath = String(pathname || window.location.pathname || '/').split('?')[0].split('#')[0]
  window.gtag('event', 'page_view', {
    page_path: cleanPath,
    page_location: `${window.location.origin}${cleanPath}`,
    page_title: document.title,
  })
}

export function trackEvent(eventName, params = {}) {
  if (!GA_ID || typeof window === 'undefined' || typeof window.gtag !== 'function') return
  window.gtag('event', eventName, params)
}

const FUNNEL_API = (import.meta.env.VITE_USE_SAME_ORIGIN_API === 'true' ? '' : (import.meta.env.VITE_API_URL || '')) + '/api/events'

export function getUtmSource() {
  if (typeof window === 'undefined') return 'direct'
  try {
    const sp = new URLSearchParams(window.location.search)
    const raw = (sp.get('utm_source') || sp.get('ref') || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40)
    if (raw) {
      window.sessionStorage.setItem('ft_utm_source', raw)
      return raw
    }
    return window.sessionStorage.getItem('ft_utm_source') || 'direct'
  } catch {
    return 'direct'
  }
}

export function trackFunnelStep(eventId, step) {
  if (!eventId || !['views', 'selects', 'checkouts', 'proofs'].includes(step) || typeof window === 'undefined') return
  const source = getUtmSource()
  try {
    const dedupKey = `ft_funnel_${eventId}_${step}`
    if (window.sessionStorage.getItem(dedupKey)) return
    window.sessionStorage.setItem(dedupKey, '1')
  } catch {}
  fetch(`${FUNNEL_API}/${encodeURIComponent(eventId)}/track`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ step, source }),
    keepalive: true,
  }).catch(() => {})
}
