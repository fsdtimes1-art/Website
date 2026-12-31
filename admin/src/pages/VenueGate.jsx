import {isCurrentEvent} from '../lib/eventDates.mjs'
import EventSelect from '../components/EventSelect'
import { useEffect, useState } from 'react'
import { getVenueEvents, startVenueHandover, getVenueEventReport } from '../lib/api'

const STATE_BADGE = {
  cloud:  { label: 'Cloud Mode',       color: '#91a5bb', bg: 'rgba(145,165,187,0.12)' },
  active: { label: 'Venue Gate Active', color: '#f59e0b', bg: 'rgba(245,158,11,0.14)' },
  synced: { label: 'Synced & Closed',   color: '#4ade80', bg: 'rgba(34,197,94,0.14)' },
}

export default function VenueGate() {
  const [events, setEvents]         = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [fingerprint, setFingerprint] = useState('')
  const [loading, setLoading]       = useState(true)
  const [starting, setStarting]     = useState(false)
  const [exporting, setExporting]   = useState(false)
  const [error, setError]           = useState(null)
  const [notice, setNotice]         = useState(null)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const data = await getVenueEvents()
      setEvents(data || [])
      if (!data?.some(e=>e.id===selectedId)) setSelectedId(data?.find(e=>isCurrentEvent(e))?.id||'')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const selected = events.find(e => e.id === selectedId) || null

  async function handleStart(e) {
    e.preventDefault()
    if (!selected || !fingerprint.trim()) return
    if (!window.confirm(
      `Start Offline Venue Handover for "${selected.name}"?\n\n` +
      'This locks online purchases and ticket edits for this event until the laptop hub finishes and syncs back.'
    )) return
    setStarting(true)
    setError(null)
    setNotice(null)
    try {
      const res = await startVenueHandover(selected.id, fingerprint.trim())
      setNotice(`Handover started for "${res.event}" — ${res.total} scannable entries ready to download on the venue laptop.`)
      setFingerprint('')
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setStarting(false)
    }
  }

  async function handleExportEventCSV() {
    if (!selected) return
    setExporting(true)
    try {
      const data = await getVenueEventReport(selected.id)
      const cell = (v) => `"${String(v ?? '').replace(/^[\s=+@-]/, "'$&").replaceAll('"', '""')}"`
      const headers = ['Event', 'Type', 'Category', 'Pass / Serial', 'Holder', 'Status', 'Scanned At']
      const lines = (data.rows || []).map(r => [
        r.event,
        r.type,
        r.category,
        r.label,
        r.holder,
        r.scanned ? 'Admitted' : 'Not Scanned',
        r.scannedAt ? new Date(r.scannedAt).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' }) : '',
      ].map(cell).join(','))
      const csv = [headers.join(','), ...lines].join('\r\n')
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `venue-report-${selected.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`
      document.body.appendChild(a); a.click(); document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(err.message)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="admin-form-page" style={{ padding: '36px 40px', maxWidth: '1120px' }}>
      <p style={{ color: 'var(--gray-mid)', fontSize: '11px', fontWeight: 600, letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px' }}>
        Offline &amp; LAN Gate Operations
      </p>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '16px', marginBottom: '26px' }}>
        <div>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '40px', letterSpacing: '3px', color: 'var(--white)', lineHeight: 1 }}>
            VENUE GATE
          </h1>
          <p style={{ color: 'var(--gray-mid)', fontSize: '13px', marginTop: '6px' }}>
            Event-wise offline handover, category breakdown, and post-event gate reconciliation.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <EventSelect events={events} placeholder="Select event"
            className="input"
            value={selectedId}
            onValue={next => setSelectedId(next)}
            style={{ minWidth: '240px', fontSize: '13px' }}
           />
          <button type="button" onClick={load} className="btn-ghost" style={{ padding: '10px 14px', fontSize: '12px' }}>
            ↻ Refresh
          </button>
          <button
            type="button"
            onClick={handleExportEventCSV}
            disabled={!selected || exporting}
            className="btn-gold"
            style={{ padding: '10px 16px', fontSize: '12px' }}
          >
            {exporting ? 'Exporting…' : '⬇ Event CSV'}
          </button>
        </div>
      </div>

      {error && (
        <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', borderRadius: '10px', padding: '12px 16px', marginBottom: '18px', fontSize: '13px' }}>
          {error}
        </div>
      )}
      {notice && (
        <div style={{ background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.35)', color: '#4ade80', borderRadius: '10px', padding: '12px 16px', marginBottom: '18px', fontSize: '13px' }}>
          {notice}
        </div>
      )}

      {loading ? (
        <div style={{ padding: '60px', textAlign: 'center', color: 'var(--gray-mid)' }}>Loading events…</div>
      ) : !selected ? (
        <div style={{ padding: '60px', textAlign: 'center', color: 'var(--gray-mid)' }}>No events found.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Event Header & Status */}
          {(() => {
            const badge = STATE_BADGE[selected.venue_state] || STATE_BADGE.cloud
            const c = selected.counts || {}
            return (
              <div style={{ background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '12px', padding: '20px 24px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
                  <div>
                    <h2 style={{ color: 'var(--white)', fontSize: '20px', fontWeight: 700, margin: 0 }}>{selected.name}</h2>
                    <p style={{ color: 'var(--gray-mid)', fontSize: '12px', marginTop: '4px' }}>
                      {selected.venue || 'Venue TBA'} · {selected.date ? new Date(selected.date).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' }) : ''}
                    </p>
                  </div>
                  <span style={{ background: badge.bg, color: badge.color, fontSize: '11px', fontWeight: 800, padding: '5px 12px', borderRadius: '999px', textTransform: 'uppercase' }}>
                    {badge.label}
                  </span>
                </div>

                {/* Event-Wise Stats Grid */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px' }}>
                  {[
                    { label: 'Total Scannable', val: c.totalScannable ?? 0, sub: `${c.staffPasses ?? 0} staff passes` },
                    { label: 'Admitted / Scanned', val: c.totalScanned ?? 0, sub: `${c.remaining ?? 0} remaining`, color: '#4ade80' },
                    { label: 'E-Tickets', val: `${c.electronicScanned ?? 0} / ${c.electronicTotal ?? 0}`, sub: 'Scanned / Total' },
                    { label: 'Physical Tickets', val: `${c.physicalScanned ?? 0} / ${c.physicalTotal ?? 0}`, sub: 'Scanned / Active' },
                  ].map(card => (
                    <div key={card.label} style={{ background: 'var(--black-3)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: '10px', padding: '14px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--gray-mid)', textTransform: 'uppercase', letterSpacing: '0.7px' }}>{card.label}</div>
                      <div style={{ fontSize: '22px', fontWeight: 800, color: card.color || 'var(--gold)', marginTop: '4px' }}>{card.val}</div>
                      <div style={{ fontSize: '11px', color: 'var(--gray-mid)', marginTop: '2px' }}>{card.sub}</div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })()}

          {/* Category-Wise Breakdown */}
          <div style={{ background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '12px', padding: '20px 24px' }}>
            <h3 style={{ color: 'var(--gold)', fontSize: '12px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '14px' }}>
              Category-Wise Breakdown ({selected.name})
            </h3>
            {(!selected.categories || selected.categories.length === 0) ? (
              <p style={{ color: 'var(--gray-mid)', fontSize: '13px' }}>No categories configured for this event.</p>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '12px' }}>
                {selected.categories.map(cat => (
                  <div key={cat.id} style={{ background: 'var(--black-3)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: '10px', padding: '14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                      <strong style={{ color: 'var(--white)', fontSize: '14px' }}>{cat.name}</strong>
                      <span style={{ color: '#4ade80', fontSize: '12px', fontWeight: 700 }}>{cat.scanned} / {cat.total}</span>
                    </div>
                    <div style={{ height: '6px', background: 'rgba(255,255,255,0.08)', borderRadius: '999px', overflow: 'hidden' }}>
                      <div style={{
                        width: `${cat.total ? Math.round((cat.scanned / cat.total) * 100) : 0}%`,
                        height: '100%', background: 'var(--gold)',
                      }} />
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--gray-mid)', marginTop: '6px' }}>
                      {cat.remaining} remaining
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Start Offline Handover Form */}
          <form onSubmit={handleStart} style={{ background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '12px', padding: '20px 24px' }}>
            <h3 style={{ color: 'var(--gold)', fontSize: '12px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '8px' }}>
              Start Offline Laptop Handover
            </h3>
            <p style={{ color: 'var(--gray-mid)', fontSize: '12px', lineHeight: 1.5, marginBottom: '14px' }}>
              Run <code style={{ color: 'var(--white)' }}>venue-gate</code> on your gate laptop (<code style={{ color: 'var(--white)' }}>http://127.0.0.1:8787</code>), copy the 64-character <strong>Hub Fingerprint</strong>, paste it below, and click Start Handover. Then click <strong>Download roster</strong> on the laptop.
            </p>
            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="text"
                className="input"
                required
                placeholder="Paste 64-char Venue Hub Fingerprint…"
                value={fingerprint}
                onChange={e => setFingerprint(e.target.value)}
                style={{ flex: 1, minWidth: 'min(100%,280px)', fontFamily: 'monospace', fontSize: '12px' }}
              />
              <button
                type="submit"
                disabled={starting || selected.venue_state === 'active'}
                className="btn-gold"
                style={{ padding: '11px 20px', fontSize: '12px', opacity: selected.venue_state === 'active' ? 0.5 : 1 }}
              >
                {starting ? 'Starting…' : selected.venue_state === 'active' ? 'Handover Already Active' : '🔒 Start Handover'}
              </button>
            </div>
          </form>

          {/* Past / Active Runs for This Event */}
          {selected.runs?.length > 0 && (
            <div style={{ background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '12px', padding: '20px 24px' }}>
              <h3 style={{ color: 'var(--gold)', fontSize: '12px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '12px' }}>
                Handover History ({selected.name})
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {selected.runs.map(r => (
                  <div key={r.run_id} style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', background: 'var(--black-3)', borderRadius: '8px', padding: '10px 14px', fontSize: '12px' }}>
                    <div>
                      <strong style={{ color: 'var(--white)' }}>{r.state.toUpperCase()}</strong>
                      <span style={{ color: 'var(--gray-mid)', marginLeft: '10px' }}>
                        {r.admitted_count} / {r.total_rows} admitted · By {r.started_by || 'admin'}
                      </span>
                    </div>
                    <div style={{ color: 'var(--gray-mid)' }}>
                      Started: {new Date(r.started_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}
                      {r.synced_at ? ` · Synced: ${new Date(r.synced_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
