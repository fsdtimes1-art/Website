import { useEffect, useState } from 'react'
import { getAuditLogs } from '../lib/api'

const TYPE_META = {
  batch_print:   { label: 'Batch Print',   color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
  ticket_void:   { label: 'E-Ticket Void', color: '#f87171', bg: 'rgba(239,68,68,0.12)' },
  physical_void: { label: 'Physical Void', color: '#f87171', bg: 'rgba(239,68,68,0.12)' },
  access_key:    { label: 'Access Key',    color: '#a9f4ff', bg: 'rgba(41,220,255,0.12)' },
  order_review:  { label: 'Order Review',  color: '#4ade80', bg: 'rgba(34,197,94,0.12)' },
}

export default function AuditLogs() {
  const [logs, setLogs]       = useState([])
  const [filter, setFilter]   = useState('all')
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState(null)

  useEffect(() => {
    getAuditLogs()
      .then(setLogs)
      .catch(err => setError(err.message))
      .finally(() => setLoading(false))
  }, [])

  const filtered = filter === 'all' ? logs : logs.filter(l => l.type === filter)

  return (
    <div style={{ padding: '36px 40px', maxWidth: '1040px' }}>
      <p style={{ color: 'var(--gray-mid)', fontSize: '11px', fontWeight: 600, letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px' }}>
        Security &amp; Accountability
      </p>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '40px', letterSpacing: '3px', color: 'var(--white)', lineHeight: 1, marginBottom: '18px' }}>
        AUDIT LOG
      </h1>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '20px' }}>
        {[
          { id: 'all', label: 'All Activity' },
          { id: 'batch_print', label: '🖨️ Batch Prints' },
          { id: 'ticket_void', label: '✕ E-Ticket Voids' },
          { id: 'physical_void', label: '🎟️ Physical Voids' },
          { id: 'order_review', label: '🧾 Order Reviews' },
          { id: 'access_key', label: '🔑 Access Keys' },
        ].map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setFilter(t.id)}
            style={{
              padding: '7px 14px', borderRadius: '8px', fontSize: '12px', cursor: 'pointer',
              background: filter === t.id ? 'var(--gold)' : 'var(--black-2)',
              color: filter === t.id ? '#000' : 'var(--gray-light)',
              fontWeight: filter === t.id ? 700 : 500,
              border: '1px solid rgba(255,255,255,0.08)',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', borderRadius: '10px', padding: '12px 16px', marginBottom: '20px', fontSize: '13px' }}>
          {error}
        </div>
      )}

      <div style={{ background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: '12px', overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--gray-mid)' }}>Loading audit logs…</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--gray-mid)', fontSize: '13px' }}>No activity recorded yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {filtered.map(log => {
              const meta = TYPE_META[log.type] || { label: log.type, color: 'var(--gold)', bg: 'rgba(255,255,255,0.05)' }
              return (
                <div key={log.id} style={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap',
                  padding: '14px 18px', borderBottom: '1px solid rgba(255,255,255,0.05)',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <span style={{ background: meta.bg, color: meta.color, fontSize: '10px', fontWeight: 700, padding: '3px 8px', borderRadius: '6px', textTransform: 'uppercase' }}>
                      {meta.label}
                    </span>
                    <div>
                      <div style={{ color: 'var(--white)', fontSize: '13px', fontWeight: 600 }}>{log.action}</div>
                      <div style={{ color: 'var(--gray-mid)', fontSize: '11px', marginTop: '2px' }}>
                        By <strong style={{ color: 'var(--gray-light)' }}>{log.actor}</strong> · {log.detail}
                      </div>
                    </div>
                  </div>
                  <div style={{ color: 'var(--gray-mid)', fontSize: '11px', whiteSpace: 'nowrap' }}>
                    {log.timestamp ? new Date(log.timestamp).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' }) : '—'}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
