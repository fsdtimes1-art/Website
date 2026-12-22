import { useEffect, useState } from 'react'
import { Link }                from 'react-router-dom'
import { getDashboard }        from '../lib/api'
import StatCard                from '../components/StatCard'

export default function Dashboard() {
  const [data,            setData]            = useState(null)
  const [selectedEventId, setSelectedEventId] = useState('')
  const [loading,         setLoading]         = useState(true)
  const [error,           setError]           = useState(null)

  useEffect(() => {
    setLoading(true)
    getDashboard(selectedEventId || null)
      .then(setData)
      .catch(err => setError(err.message))
      .finally(() => setLoading(false))
  }, [selectedEventId])

  return (
    <div style={{ padding: '36px 40px', maxWidth: '1200px' }}>

      {/* ── Page header ── */}
      <div style={{
        display:        'flex',
        justifyContent: 'space-between',
        alignItems:     'flex-start',
        marginBottom:   '36px',
        flexWrap:       'wrap',
        gap:            '16px',
      }}>
        <div>
          <p style={{
            color:         'var(--gray-mid)',
            fontSize:      '11px',
            fontWeight:    '600',
            letterSpacing: '2px',
            textTransform: 'uppercase',
            marginBottom:  '6px',
          }}>
            Overview
          </p>
          <h1 style={{
            fontFamily:    'var(--font-display)',
            fontSize:      '40px',
            letterSpacing: '3px',
            color:         'var(--white)',
            lineHeight:    '1',
          }}>
            DASHBOARD
          </h1>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            className="input"
            value={selectedEventId}
            onChange={e => setSelectedEventId(e.target.value)}
            style={{ width: 'auto', minWidth: '210px', padding: '10px 14px', fontSize: '13px', cursor: 'pointer' }}
          >
            <option value="">All Events (Overall)</option>
            {(data?.eventsList || []).map(ev => (
              <option key={ev.id} value={ev.id}>{ev.name}</option>
            ))}
          </select>
          <Link to="/events/new" className="btn-gold" style={{ fontSize: '13px', padding: '10px 20px' }}>
            + New Event
          </Link>
          <Link to="/scan" className="btn-ghost" style={{ fontSize: '13px', padding: '10px 20px' }}>
            📷 Scan Ticket
          </Link>
        </div>
      </div>

      {/* ── Loading ── */}
      {loading && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '100px 0' }}>
          <div className="spinner" />
        </div>
      )}

      {/* ── Error ── */}
      {error && (
        <div style={{
          background:   'rgba(239,68,68,0.1)',
          border:       '1px solid rgba(239,68,68,0.3)',
          borderRadius: '10px',
          padding:      '20px 24px',
          color:        '#f87171',
          fontSize:     '14px',
          display:      'flex',
          gap:          '10px',
          alignItems:   'center',
        }}>
          <span>⚠️</span> {error}
        </div>
      )}

      {data && (
        <>
          {/* ── E-Ticket stat cards ── */}
          <div style={{
            display:             'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap:                 '20px',
            marginBottom:        '16px',
          }}>
            <StatCard
              label="Total Revenue"
              value={`PKR ${Number(data.netRevenue ?? data.totalRevenue).toLocaleString()}`}
              icon="💰"
              sub={data.voidedRevenue > 0
                ? `Gross PKR ${Number(data.totalRevenue).toLocaleString()} − PKR ${Number(data.voidedRevenue).toLocaleString()} voided`
                : 'From completed purchases'}
              highlight
            />
            <StatCard
              label="E-Tickets Sold (Paid)"
              value={data.totalTickets.toLocaleString()}
              icon="🎟️"
              sub={`${data.scannedTickets} entered · ${data.remainingTickets ?? Math.max(0, data.totalTickets - data.scannedTickets - (data.voidedTickets ?? 0))} remaining · ${data.prTickets ?? 0} PR/Comp`}
            />
            <StatCard
              label="Active Events"
              value={data.activeEvents}
              icon="🎭"
              sub={`${data.totalEvents} total events`}
            />
            <StatCard
              label="Entry / Scan Rate"
              value={
                data.totalTickets > 0
                  ? `${Math.round((data.scannedTickets / data.totalTickets) * 100)}%`
                  : '—'
              }
              icon="📷"
              sub={`${data.scannedTickets} entered of ${data.totalTickets}`}
            />
          </div>

          {/* ── Physical Tickets section ── */}
          {data.physicalTickets && (
            <div style={{ marginBottom: '26px' }}>
              <p style={{
                color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600',
                letterSpacing: '2px', textTransform: 'uppercase',
                marginBottom: '12px', marginTop: '8px',
              }}>
                Physical Tickets {selectedEventId ? '(Selected Event)' : ''}
              </p>
              <div style={{
                display:             'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap:                 '12px',
              }}>
                {[
                  { label: 'Total Generated', value: data.physicalTickets.total,     icon: '🖨️' },
                  { label: 'Active / Sold',   value: data.physicalTickets.active,    icon: '✅' },
                  { label: 'Entered (Scanned)', value: data.physicalTickets.scanned, icon: '📷' },
                  { label: 'Remaining Entry', value: data.physicalTickets.remaining ?? Math.max(0, data.physicalTickets.active - data.physicalTickets.scanned), icon: '⏳' },
                  { label: 'Inactive',        value: data.physicalTickets.inactive,  icon: '📋' },
                  { label: 'Voided',          value: data.physicalTickets.voided,    icon: '❌' },
                ].map((s, i) => (
                  <div key={i} style={{
                    background: 'var(--black-2)',
                    border: '1px solid rgba(255,255,255,0.06)',
                    borderRadius: '10px', padding: '14px 16px',
                    display: 'flex', alignItems: 'center', gap: '12px',
                  }}>
                    <span style={{ fontSize: '20px' }}>{s.icon}</span>
                    <div>
                      <p style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1px', textTransform: 'uppercase' }}>
                        {s.label}
                      </p>
                      <p style={{
                        fontFamily: 'var(--font-display)', fontSize: '22px',
                        letterSpacing: '1px', color: 'var(--white)',
                      }}>
                        {s.value ?? 0}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── Event Passes & On-Spot Billing section ── */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '16px', marginBottom: '32px' }}>
            {/* Event Passes Breakdown */}
            <div style={{
              background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '12px', padding: '18px 20px',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <p style={{ color: 'var(--gold)', fontSize: '10px', fontWeight: '700', letterSpacing: '2px', textTransform: 'uppercase' }}>
                  🪪 Event Passes Generated
                </p>
                <span style={{ fontFamily: 'var(--font-display)', fontSize: '24px', color: 'var(--white)' }}>
                  {data.eventPasses?.total ?? 0}
                </span>
              </div>
              {Object.keys(data.eventPasses?.byType || {}).length === 0 ? (
                <p style={{ color: 'var(--gray-dark)', fontSize: '12px' }}>No passes generated for this selection yet.</p>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {Object.entries(data.eventPasses.byType).map(([type, count]) => (
                    <div key={type} style={{
                      background: 'var(--black-3)', border: '1px solid rgba(255,255,255,0.08)',
                      borderRadius: '8px', padding: '6px 12px', fontSize: '12px',
                    }}>
                      <span style={{ color: 'var(--gray-light)' }}>{type}: </span>
                      <strong style={{ color: 'var(--gold)' }}>{count}</strong>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* On-Spot Event Day Billing */}
            <div style={{
              background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '12px', padding: '18px 20px',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <p style={{ color: 'var(--gold)', fontSize: '10px', fontWeight: '700', letterSpacing: '2px', textTransform: 'uppercase' }}>
                  💵 On-Spot Event Day Sales
                </p>
                <span style={{ fontFamily: 'var(--font-display)', fontSize: '22px', color: 'var(--gold)' }}>
                  PKR {Number(data.onSpot?.revenue || 0).toLocaleString()}
                </span>
              </div>
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                <div style={{ background: 'var(--black-3)', borderRadius: '8px', padding: '8px 14px', fontSize: '12px' }}>
                  <span style={{ color: 'var(--gray-mid)' }}>Physical Handed: </span>
                  <strong style={{ color: 'var(--white)' }}>{data.onSpot?.physicalTicketsSold ?? 0} tickets</strong>
                  <span style={{ color: 'var(--gray-dark)' }}> ({data.onSpot?.physicalCount ?? 0} invoices)</span>
                </div>
                <div style={{ background: 'var(--black-3)', borderRadius: '8px', padding: '8px 14px', fontSize: '12px' }}>
                  <span style={{ color: 'var(--gray-mid)' }}>On-Spot E-Tickets: </span>
                  <strong style={{ color: '#4ade80' }}>{data.onSpot?.eticketCount ?? 0} orders</strong>
                </div>
              </div>
            </div>
          </div>

          {/* ── Divider ── */}
          <div className="divider" style={{ marginBottom: '36px' }} />

          {/* ── Per-event breakdown ── */}
          <div style={{ marginBottom: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{
              fontFamily:    'var(--font-display)',
              fontSize:      '22px',
              letterSpacing: '2px',
              color:         'var(--white)',
            }}>
              EVENT BREAKDOWN
            </h2>
            <Link
              to="/events"
              style={{
                color:          'var(--gold)',
                fontSize:       '13px',
                textDecoration: 'none',
                fontWeight:     '500',
              }}
            >
              Manage Events →
            </Link>
          </div>

          <div style={{
            background:   'var(--black-2)',
            border:       '1px solid rgba(255,255,255,0.06)',
            borderRadius: '12px',
            overflow:     'hidden',
          }}>
            {data.eventStats.length === 0 ? (
              <div style={{ padding: '48px', textAlign: 'center', color: 'var(--gray-mid)' }}>
                <p style={{ fontSize: '40px', marginBottom: '12px' }}>🎭</p>
                <p>No events yet. <Link to="/events/new" style={{ color: 'var(--gold)' }}>Create one →</Link></p>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Event</th>
                      <th>Date</th>
                      <th>Tickets Sold</th>
                      <th>Revenue</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.eventStats.map(event => (
                      <DashboardEventRow key={event.id} event={event} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* ── Quick links ── */}
          <div style={{
            display:             'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap:                 '16px',
            marginTop:           '36px',
          }}>
            {[
              { to: '/purchases', icon: '🧾', label: 'View All Purchases',  desc: 'Browse every ticket buyer' },
              { to: '/scan',      icon: '📷', label: 'Scan Tickets',        desc: 'QR code entry scanner' },
              { to: '/portfolio', icon: '🏆', label: 'Manage Portfolio',    desc: 'Add past event showcases' },
              { to: '/events/new',icon: '➕', label: 'Create New Event',    desc: 'Set up ticketing in minutes' },
            ].map(item => (
              <Link
                key={item.to}
                to={item.to}
                style={{
                  display:       'flex',
                  flexDirection: 'column',
                  gap:           '8px',
                  padding:       '20px',
                  background:    'var(--black-2)',
                  border:        '1px solid rgba(255,255,255,0.06)',
                  borderRadius:  '10px',
                  textDecoration:'none',
                  transition:    'border-color 0.2s, transform 0.15s',
                }}
                onMouseEnter={e => {
                  e.currentTarget.style.borderColor = 'rgba(245,158,11,0.3)'
                  e.currentTarget.style.transform   = 'translateY(-2px)'
                }}
                onMouseLeave={e => {
                  e.currentTarget.style.borderColor = 'rgba(255,255,255,0.06)'
                  e.currentTarget.style.transform   = 'translateY(0)'
                }}
              >
                <span style={{ fontSize: '24px' }}>{item.icon}</span>
                <p style={{
                  fontFamily:    'var(--font-display)',
                  fontSize:      '16px',
                  letterSpacing: '1px',
                  color:         'var(--white)',
                }}>
                  {item.label}
                </p>
                <p style={{ color: 'var(--gray-mid)', fontSize: '12px' }}>
                  {item.desc}
                </p>
              </Link>
            ))}
          </div>

        </>
      )}
    </div>
  )
}

function DashboardEventRow({ event }) {
  const isPast = new Date(event.date) < new Date()

  const formattedDate = new Date(event.date).toLocaleDateString('en-PK', {
    day:   'numeric',
    month: 'short',
    year:  'numeric',
  })

  return (
    <tr>
      <td>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <p style={{ color: 'var(--white)', fontSize: '14px', fontWeight: '500' }}>
            {event.name}
          </p>
          {isPast && (
            <span style={{
              fontSize:   '10px',
              color:      'var(--gray-mid)',
              background: 'rgba(255,255,255,0.06)',
              padding:    '1px 6px',
              borderRadius: '10px',
            }}>
              PAST
            </span>
          )}
        </div>
      </td>

      <td>
        <span style={{ color: 'var(--gray-light)', fontSize: '13px' }}>
          {formattedDate}
        </span>
      </td>

      <td>
        <span style={{
          fontFamily:    'var(--font-display)',
          fontSize:      '18px',
          letterSpacing: '1px',
          color:         event.tickets_sold > 0 ? 'var(--white)' : 'var(--gray-dark)',
        }}>
          {event.tickets_sold.toLocaleString()}
        </span>
      </td>

      <td>
        <span style={{
          fontFamily:    'var(--font-display)',
          fontSize:      '18px',
          letterSpacing: '1px',
          color:         event.revenue > 0 ? 'var(--gold)' : 'var(--gray-dark)',
        }}>
          {event.revenue > 0 ? `PKR ${Number(event.revenue).toLocaleString()}` : '—'}
        </span>
      </td>

      <td>
        <span style={{
          display:       'inline-flex',
          alignItems:    'center',
          gap:           '5px',
          background:    event.is_active
                           ? 'rgba(34,197,94,0.1)'
                           : 'rgba(239,68,68,0.1)',
          border:        event.is_active
                           ? '1px solid rgba(34,197,94,0.3)'
                           : '1px solid rgba(239,68,68,0.3)',
          color:         event.is_active ? '#4ade80' : '#f87171',
          fontSize:      '10px',
          fontWeight:    '700',
          letterSpacing: '0.5px',
          padding:       '4px 10px',
          borderRadius:  '20px',
        }}>
          <span style={{
            width:        '5px',
            height:       '5px',
            borderRadius: '50%',
            background:   event.is_active ? '#4ade80' : '#f87171',
          }} />
          {event.is_active ? 'LIVE' : 'HIDDEN'}
        </span>
      </td>

      <td>
        <Link
          to={`/events/${event.id}/edit`}
          style={{
            color:          'var(--gold)',
            fontSize:       '12px',
            textDecoration: 'none',
            fontWeight:     '500',
          }}
        >
          Edit →
        </Link>
      </td>
    </tr>
  )
}