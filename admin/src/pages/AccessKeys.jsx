import Notifications from '../components/Notifications'
import { useEffect, useState } from 'react'
import { getAdminEvents, listSessions, endSession, getAccessKeys, createAccessKey, revokeAccessKey } from '../lib/api'

export default function AccessKeys() {
  const [events,setEvents]=useState([])
  const [eventId,setEventId]=useState('')
  const [sessions,setSessions] = useState([])
  async function revoke(id) {
    if (!window.confirm(id==='others'?'Sign out all other devices, including gate scanners?':'Sign out this device?')) return
    try { await endSession(id); await load() } catch (e) { setError(e.message) }
  }
  const [keys, setKeys]         = useState([])
  const [loading, setLoading]   = useState(true)
  const [creating, setCreating] = useState(false)
  const [label, setLabel]       = useState('')
  const [role, setRole]         = useState('admin')
  const [neverExpires, setNeverExpires] = useState(false)
  const [newPlainKey, setNewPlainKey]   = useState(null)
  const [error, setError]       = useState(null)

  useEffect(()=>{
    if(!newPlainKey) return
    const timer=setTimeout(()=>setNewPlainKey(null),60000)
    return ()=>clearTimeout(timer)
  },[newPlainKey])
  async function load() {
    setLoading(true)
    try {
      const data = await getAccessKeys()
      setKeys(data)
      setEvents(await getAdminEvents())
      setSessions(await listSessions())
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  async function handleCreate(e) {
    e.preventDefault()
    if (!label.trim()) return
    setCreating(true)
    setError(null)
    try {
      const res = await createAccessKey({
        label: label.trim(),eventId,
        role,
        neverExpires: role === 'admin' ? neverExpires : false,
      })
      setNewPlainKey({ ...res.key, plainKey: res.plainKey })
      setLabel('')
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setCreating(false)
    }
  }

  async function handleRevoke(k) {
    if (!window.confirm(`Revoke key "${k.label}" (${k.key_prefix})? Any active sessions using it will be logged out immediately.`)) return
    try {
      await revokeAccessKey(k.id)
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div style={{ padding: '36px 40px', maxWidth: '1040px' }}>
      <p style={{ color: 'var(--gray-mid)', fontSize: '11px', fontWeight: 600, letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px' }}>
        Security &amp; Access Control
      </p>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '40px', letterSpacing: '3px', color: 'var(--white)', lineHeight: 1, marginBottom: '8px' }}>
        ACCESS KEYS
      </h1>
      <p style={{ color: 'var(--gray-mid)', fontSize: '13px', marginBottom: '28px' }}>
        Generate named Admin keys (with optional 30-day access for your personal phone/PC) and 1-hour Scanner keys for gate staff.
      </p>

      {error && (
        <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', borderRadius: '10px', padding: '12px 16px', marginBottom: '20px', fontSize: '13px' }}>
          {error}
        </div>
      )}

      <Notifications/>
      {newPlainKey && (
        <div style={{ background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.4)', borderRadius: '12px', padding: '18px 20px', marginBottom: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <strong style={{ color: '#4ade80', fontSize: '14px' }}>
              ✅ Key Created for &ldquo;{newPlainKey.label}&rdquo; — Copy Now (hidden after 60 seconds)
            </strong>
            <button type="button" onClick={() => setNewPlainKey(null)} style={{ background: 'transparent', border: 'none', color: 'var(--gray-mid)', cursor: 'pointer', fontSize: '14px' }}>✕</button>
          </div>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <code style={{ background: 'var(--black)', border: '1px solid rgba(255,255,255,0.12)', padding: '10px 14px', borderRadius: '8px', color: 'var(--gold)', fontSize: '14px', fontFamily: 'monospace', userSelect: 'all' }}>
              {newPlainKey.plainKey}
            </code>
            <button
              type="button"
              className="btn-gold"
              style={{ padding: '9px 16px', fontSize: '12px' }}
              onClick={() => navigator.clipboard?.writeText(newPlainKey.plainKey)}
            >
              📋 Copy Key
            </button>
          </div>
        </div>
      )}

      {/* Create Key Form */}
      <form onSubmit={handleCreate} style={{ background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: '12px', padding: '22px 24px', marginBottom: '28px' }}>
        <p style={{ color: 'var(--gold)', fontSize: '12px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '14px' }}>
          + Generate New Key
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', alignItems: 'end' }}>
          <div>
            <label style={{ display: 'block', fontSize: '11px', color: 'var(--gray-mid)', marginBottom: '6px', textTransform: 'uppercase' }}>Device / Staff Label</label>
            <input
              type="text"
              className="input"
              required
              placeholder="e.g. Owner PC, My iPhone, Gate 2"
              value={label}
              onChange={e => setLabel(e.target.value)}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '11px', color: 'var(--gray-mid)', marginBottom: '6px', textTransform: 'uppercase' }}>Role</label>
            <select className="input" value={role} onChange={e => setRole(e.target.value)}>
              <option value="admin">👑 Admin (Full Access)</option>
              <option value="scanner">📷 Gate Scanner (1-Hour Timer)</option>
            </select>
          </div>
          {role==='scanner' && <select className="input" required aria-label="Scanner event" value={eventId} onChange={e=>setEventId(e.target.value)}>
            <option value="">Choose scanner event</option>{events.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}
          </select>}
          {role === 'admin' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', background: 'var(--black-3)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '8px', padding: '10px 12px', fontSize: '12px', color: 'var(--white)' }}>
              <input type="checkbox" checked={neverExpires} onChange={e => setNeverExpires(e.target.checked)} style={{ accentColor: 'var(--gold)', width: '16px', height: '16px' }} />
              <span>Trust this device for 30 days</span>
            </label>
          )}
          <button type="submit" disabled={creating} className="btn-gold" style={{ padding: '11px 20px', fontSize: '13px' }}>
            {creating ? 'Generating…' : '🔑 Generate Key'}
          </button>
        </div>
      </form>

      <section className="card" style={{padding:18,marginBottom:20}}>
        <h3>Active sessions</h3>
        {sessions.map(s=><div key={s.session_id} style={{display:'flex',flexWrap:'wrap',gap:12,alignItems:'center',padding:'10px 0'}}>
          <strong>{s.admin_account}</strong> {s.role} &middot; Logged in {new Date(s.created_at).toLocaleString()}
          {s.current ? ' (this device)' : <button className="btn btn-secondary" onClick={()=>revoke(s.session_id)}>Sign out</button>}
        </div>)}
        {sessions.some(s=>!s.current) && <button className="btn btn-secondary" onClick={()=>revoke('others')}>Sign out all other devices</button>}
      </section>
      <div style={{ background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: '12px', overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--gray-mid)' }}>Loading keys…</div>
        ) : keys.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--gray-mid)', fontSize: '13px' }}>
            No generated keys yet. Your master env keys (`ADMIN_SECRET_KEY` / `SCANNER_SECRET_KEY`) still work, or generate named device keys above.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.08)', textAlign: 'left', color: 'var(--gray-mid)', fontSize: '11px', textTransform: 'uppercase' }}>
                  <th style={{ padding: '12px 16px' }}>Label</th>
                  <th style={{ padding: '12px 16px' }}>Role</th>
                  <th style={{ padding: '12px 16px' }}>Prefix</th>
                  <th style={{ padding: '12px 16px' }}>Session Mode</th>
                  <th style={{ padding: '12px 16px' }}>Status</th>
                  <th style={{ padding: '12px 16px' }}>Last Used</th>
                  <th style={{ padding: '12px 16px' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {keys.map(k => (
                  <tr key={k.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                    <td style={{ padding: '12px 16px', color: 'var(--white)', fontWeight: 600 }}>{k.label}{k.role==='admin' && <details><summary style={{cursor:'pointer',fontSize:11}}>Authenticator setup ID</summary><code>{k.id}</code></details>}</td>
                    <td style={{ padding: '12px 16px' }}>
                      <span style={{
                        padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 700,
                        background: k.role === 'admin' ? 'rgba(245,158,11,0.14)' : 'rgba(41,220,255,0.14)',
                        color: k.role === 'admin' ? 'var(--gold)' : '#a9f4ff',
                      }}>
                        {k.role.toUpperCase()} {k.role==="scanner" && (events.find(e=>e.id===k.event_id)?.name || "Legacy - reissue key")}
                      </span>
                    </td>
                    <td style={{ padding: '12px 16px', fontFamily: 'monospace', color: 'var(--gray-light)' }}>{k.key_prefix}</td>
                    <td style={{ padding: '12px 16px', color: 'var(--gray-mid)', fontSize: '12px' }}>
                      {k.role === 'scanner' ? '⏱️ 1-Hour Timer' : (k.never_expires ? '♾️ Trusted (30 days)' : '⏱️ 12-Hour Session')}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <span style={{ color: k.is_active ? '#4ade80' : '#f87171', fontWeight: 700, fontSize: '12px' }}>
                        {k.is_active ? '● Active' : '✕ Revoked'}
                      </span>
                    </td>
                    <td style={{ padding: '12px 16px', color: 'var(--gray-mid)', fontSize: '12px' }}>
                      {k.last_used_at ? new Date(k.last_used_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' }) : 'Never'}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      {k.is_active && (
                        <button
                          type="button"
                          onClick={() => handleRevoke(k)}
                          style={{
                            background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)',
                            color: '#f87171', fontSize: '11px', fontWeight: 700, padding: '5px 10px', borderRadius: '6px', cursor: 'pointer',
                          }}
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
