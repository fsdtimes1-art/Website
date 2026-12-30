import { useEffect, useState } from 'react'
import { getAdminEvents, previewCampaign, sendCampaign } from '../lib/api'

const AUDIENCES = [
  {
    id: 'past_buyers',
    title: 'Previous Event Buyers',
    desc: 'Email unique customers who completed bookings for past events (skips anyone who already booked the target event).',
  },
  {
    id: 'incomplete',
    title: 'Incomplete & Expired Orders',
    desc: 'Recover buyers for the selected event who reserved or started WhatsApp/Transfer checkout without completing payment.',
  },
  {
    id: 'both',
    title: 'Both (Past Buyers + Incomplete Orders)',
    desc: 'Reach both previous attendees and incomplete/expired orders in one deduplicated send.',
  },
]

export default function Promotions() {
  const [events, setEvents] = useState([])
  const [eventId, setEventId] = useState('')
  const [audience, setAudience] = useState('past_buyers')
  const [sourceEventId, setSourceEventId] = useState('')
  const [includeReminded, setIncludeReminded] = useState(true)
  const [promoCode, setPromoCode] = useState('')
  const [customSubject, setCustomSubject] = useState('')
  const [customMessage, setCustomMessage] = useState('')

  const [preview, setPreview] = useState(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    getAdminEvents()
      .then((list) => {
        const arr = list || []
        setEvents(arr)
        const firstActive = arr.find(e => e.is_active) || arr[0]
        if (firstActive) setEventId(firstActive.id)
      })
      .catch(err => setError(err.message))
  }, [])

  useEffect(() => {
    if (!eventId) return
    let live = true
    setLoadingPreview(true)
    setError('')
    previewCampaign({ eventId, audience, sourceEventId, includeReminded })
      .then(data => { if (live) setPreview(data) })
      .catch(err => { if (live) setError(err.message) })
      .finally(() => { if (live) setLoadingPreview(false) })
    return () => { live = false }
  }, [eventId, audience, sourceEventId, includeReminded])

  async function handleSend(e) {
    e.preventDefault()
    if (!eventId) return
    const count = preview?.totalUnique ?? 0
    if (!count) {
      setError('No matching recipients found for this selection.')
      return
    }
    const targetName = events.find(ev => ev.id === eventId)?.name || 'this event'
    if (!window.confirm(`Send campaign email for "${targetName}" to ${count} unique recipient(s)?`)) return

    setSending(true)
    setError('')
    setResult(null)
    try {
      const res = await sendCampaign({
        eventId,
        audience,
        sourceEventId,
        includeReminded,
        promoCode: promoCode.trim().toUpperCase(),
        customSubject: customSubject.trim(),
        customMessage: customMessage.trim(),
      })
      setResult(res)
      const updated = await previewCampaign({ eventId, audience, sourceEventId, includeReminded })
      setPreview(updated)
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="admin-form-page" style={{ padding: '36px 40px', maxWidth: '1100px' }}>
      <div style={{ marginBottom: '28px' }}>
        <p style={{ color: 'var(--gray-mid)', fontSize: '11px', fontWeight: '600', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px' }}>
          Audience &amp; Recovery
        </p>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '40px', letterSpacing: '3px', color: 'var(--white)', lineHeight: '1' }}>
          PROMOTIONAL MAILS
        </h1>
        <p style={{ color: 'var(--gray-light)', fontSize: '13px', marginTop: '8px' }}>
          Promote events to previous ticket buyers or recover all incomplete &amp; expired orders in one place.
        </p>
      </div>

      {error && (
        <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', padding: '12px 16px', borderRadius: '10px', marginBottom: '18px', fontSize: '13px' }}>
          ⚠️ {error}
        </div>
      )}

      {result && (
        <div style={{ background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.35)', color: '#86efac', padding: '14px 18px', borderRadius: '10px', marginBottom: '18px', fontSize: '13px' }}>
          ✅ Campaign finished: <strong>{result.sent}</strong> sent out of <strong>{result.totalUnique}</strong> recipient(s)
          {result.failed > 0 ? ` (${result.failed} failed)` : ''}.
        </div>
      )}

      <form onSubmit={handleSend} style={{ display: 'grid', gap: '20px' }}>
        {/* Step 1: Target Event & Audience */}
        <div className="card" style={{ padding: '24px', display: 'grid', gap: '18px' }}>
          <div>
            <label style={labelStyle}>1. Target Event (What are you promoting / recovering?)</label>
            <select className="input" value={eventId} onChange={e => setEventId(e.target.value)} required>
              {events.map(ev => (
                <option key={ev.id} value={ev.id}>
                  {ev.name} {ev.is_active ? '(Live)' : '(Hidden)'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={labelStyle}>2. Choose Audience</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%,240px), 1fr))', gap: '12px' }}>
              {AUDIENCES.map(item => {
                const active = audience === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setAudience(item.id)}
                    style={{
                      textAlign: 'left',
                      padding: '14px 16px',
                      borderRadius: '10px',
                      cursor: 'pointer',
                      background: active ? 'rgba(245,158,11,0.12)' : 'var(--black-3)',
                      border: active ? '1px solid var(--gold)' : '1px solid rgba(255,255,255,0.08)',
                    }}
                  >
                    <p style={{ color: active ? 'var(--gold)' : 'var(--white)', fontWeight: '700', fontSize: '13px', marginBottom: '4px' }}>
                      {item.title}
                    </p>
                    <p style={{ color: 'var(--gray-mid)', fontSize: '12px', lineHeight: '1.45' }}>
                      {item.desc}
                    </p>
                  </button>
                )
              })}
            </div>
          </div>

          {(audience === 'past_buyers' || audience === 'both') && (
            <div>
              <label style={labelStyle}>Filter Past Buyers From (Optional)</label>
              <select className="input" value={sourceEventId} onChange={e => setSourceEventId(e.target.value)}>
                <option value="">All Previous Events</option>
                {events.filter(e => e.id !== eventId).map(ev => (
                  <option key={ev.id} value={ev.id}>{ev.name}</option>
                ))}
              </select>
            </div>
          )}

          {(audience === 'incomplete' || audience === 'both') && (
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--gray-light)', cursor: 'pointer' }}>
              <input type="checkbox" checked={includeReminded} onChange={e => setIncludeReminded(e.target.checked)} />
              Include all incomplete/expired orders (even if reminded before)
            </label>
          )}
        </div>

        {/* Live Recipient Preview */}
        <div className="card" style={{ padding: '20px 24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <p style={{ color: 'var(--gray-mid)', fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '1px' }}>
                Audience Preview
              </p>
              <p style={{ color: 'var(--white)', fontSize: '20px', fontWeight: '700', marginTop: '4px' }}>
                {loadingPreview ? 'Counting recipients…' : `${preview?.totalUnique ?? 0} unique recipient(s)`}
              </p>
              {preview && !loadingPreview && (
                <p style={{ color: 'var(--gray-mid)', fontSize: '12px', marginTop: '2px' }}>
                  Past buyers: {preview.pastCount} · Incomplete/Expired orders: {preview.incompleteCount}
                </p>
              )}
            </div>
            <button
              type="submit"
              className="btn-gold"
              disabled={sending || loadingPreview || !preview?.totalUnique}
              style={{ opacity: sending || !preview?.totalUnique ? 0.55 : 1 }}
            >
              {sending ? 'Sending Campaign…' : `📣 Send to ${preview?.totalUnique ?? 0} Recipient(s)`}
            </button>
          </div>

          {preview?.sample?.length > 0 && (
            <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px solid rgba(255,255,255,0.06)', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {preview.sample.map((s, i) => (
                <span key={i} style={{ fontSize: '11px', padding: '4px 10px', borderRadius: '999px', background: 'var(--black-3)', border: '1px solid rgba(255,255,255,0.08)', color: 'var(--gray-light)' }}>
                  {s.name} ({s.email}) · <strong style={{ color: s.kind === 'incomplete' ? 'var(--gold)' : '#86efac' }}>{s.kind === 'incomplete' ? 'Incomplete' : 'Past Buyer'}</strong>
                </span>
              ))}
              {preview.totalUnique > preview.sample.length && (
                <span style={{ fontSize: '11px', color: 'var(--gray-mid)', alignSelf: 'center' }}>
                  +{preview.totalUnique - preview.sample.length} more
                </span>
              )}
            </div>
          )}
        </div>

        {/* Step 3: Customize Email */}
        <div className="card" style={{ padding: '24px', display: 'grid', gap: '14px' }}>
          <p style={{ color: 'var(--gold)', fontSize: '11px', fontWeight: '700', letterSpacing: '1.5px', textTransform: 'uppercase' }}>
            3. Customize Email Content (Optional)
          </p>
          <div className="compact-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 220px', gap: '12px' }}>
            <div>
              <label style={labelStyle}>Custom Subject Line</label>
              <input
                className="input"
                placeholder="Leave blank for automatic branded subject"
                value={customSubject}
                onChange={e => setCustomSubject(e.target.value)}
              />
            </div>
            <div>
              <label style={labelStyle}>Highlight Promo Code</label>
              <input
                className="input"
                placeholder="e.g. FSD20"
                value={promoCode}
                onChange={e => setPromoCode(e.target.value.toUpperCase())}
              />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Personal Note / Offer Message</label>
            <textarea
              className="input"
              rows={3}
              placeholder="e.g. Limited VIP tables just opened! Book before Friday and use code FSD20 for 20% off."
              value={customMessage}
              onChange={e => setCustomMessage(e.target.value)}
            />
          </div>
        </div>
      </form>
    </div>
  )
}

const labelStyle = {
  display: 'block',
  color: 'var(--gray-mid)',
  fontSize: '11px',
  fontWeight: '700',
  letterSpacing: '1px',
  textTransform: 'uppercase',
  marginBottom: '8px',
}
