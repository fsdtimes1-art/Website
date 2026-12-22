import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { clearStoredKey, getStoredLoginAt, getStoredRole }  from '../lib/api'

const SCANNER_SESSION_MS = 60 * 60 * 1000 // 1 hour

const NAV = [
  { path: '/',                 icon: '📊', label: 'Dashboard'        },
  { path: '/events',           icon: '🎭', label: 'Events'           },
  { path: '/purchases',        icon: '🧾', label: 'Purchases'        },
  { path: '/physical-tickets', icon: '🎟️', label: 'Physical Tickets' },
  { path: '/event-passes',     icon: '🪪', label: 'Event Pass'       },
  { path: '/on-spot-billing',  icon: '💵', label: 'On-Spot Billing'  },
  { path: '/scan',             icon: '📷', label: 'Scan Ticket'      },
  { path: '/portfolio',        icon: '🏆', label: 'Portfolio'        },
  { path: '/keys',             icon: '🔑', label: 'Access Keys'      },
  { path: '/audit-logs',       icon: '📜', label: 'Audit Log'        },
]

export default function Sidebar({ isOpen, onClose }) {
  const location = useLocation()
  const navigate = useNavigate()
  const role     = getStoredRole()

  function handleLogout() {
    clearStoredKey()
    navigate('/login')
  }

  function isActive(path) {
    if (path === '/') return location.pathname === '/'
    return location.pathname.startsWith(path)
  }

  function handleNavClick() {
    onClose?.()
  }

  const visibleNav = role === 'scanner'
    ? NAV.filter(item => item.path === '/scan' || item.path === '/on-spot-billing')
    : NAV

  const [remainingSec, setRemainingSec] = useState(null)
  useEffect(() => {
    if (role !== 'scanner') return
    function update() {
      const loginAt = getStoredLoginAt()
      if (!loginAt) return
      const left = Math.max(0, Math.floor((SCANNER_SESSION_MS - (Date.now() - loginAt)) / 1000))
      setRemainingSec(left)
    }
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [role])

  const minsLeft = remainingSec !== null ? String(Math.floor(remainingSec / 60)).padStart(2, '0') : null
  const secsLeft = remainingSec !== null ? String(remainingSec % 60).padStart(2, '0') : null

  return (
    <aside
      className={`sidebar ${isOpen ? 'sidebar--open' : ''}`}
      style={{
        position:      'fixed',
        top:           0,
        left:          0,
        width:         '240px',
        height:        '100vh',
        background:    'var(--black-2)',
        borderRight:   '1px solid rgba(255,255,255,0.06)',
        display:       'flex',
        flexDirection: 'column',
        zIndex:        50,
        overflowY:     'auto',
        transition:    'transform 0.25s ease',
      }}
    >
      {/* ── Logo ── */}
      <div style={{
        padding:        '28px 24px 20px',
        borderBottom:   '1px solid rgba(255,255,255,0.06)',
        flexShrink:     0,
        display:        'flex',
        alignItems:     'center',
        justifyContent: 'space-between',
      }}>
        <div>
          <span style={{
            fontFamily:    'var(--font-display)',
            fontSize:      '17px',
            letterSpacing: '3px',
            color:         'var(--gold)',
          }}>
            FAISALABAD <span style={{ color: 'var(--white)' }}>TIMES</span>
          </span>
          <p style={{
            color:         'var(--gray-mid)',
            fontSize:      '10px',
            letterSpacing: '2px',
            textTransform: 'uppercase',
            marginTop:     '4px',
          }}>
            {role === 'scanner' ? 'Scanner' : 'Admin Panel'}
          </p>
        </div>

        <button
          onClick={onClose}
          className="sidebar-close-btn"
          style={{
            background:     'transparent',
            border:         '1px solid rgba(255,255,255,0.1)',
            borderRadius:   '6px',
            color:          'var(--gray-mid)',
            fontSize:       '16px',
            width:          '30px',
            height:         '30px',
            cursor:         'pointer',
            display:        'none',
            alignItems:     'center',
            justifyContent: 'center',
            flexShrink:     0,
          }}
        >
          ✕
        </button>
      </div>

      {/* ── Nav links ── */}
      <nav style={{
        flex:          1,
        padding:       '16px 12px',
        display:       'flex',
        flexDirection: 'column',
        gap:           '4px',
      }}>
        {visibleNav.map(item => {
          const active = isActive(item.path)
          return (
            <Link
              key={item.path}
              to={item.path}
              onClick={handleNavClick}
              style={{
                display:        'flex',
                alignItems:     'center',
                gap:            '12px',
                padding:        '11px 14px',
                borderRadius:   '8px',
                textDecoration: 'none',
                background:     active ? 'rgba(245,158,11,0.1)' : 'transparent',
                border:         active
                                  ? '1px solid rgba(245,158,11,0.2)'
                                  : '1px solid transparent',
                transition:     'all 0.15s',
              }}
              onMouseEnter={e => {
                if (!active) e.currentTarget.style.background = 'rgba(255,255,255,0.04)'
              }}
              onMouseLeave={e => {
                if (!active) e.currentTarget.style.background = 'transparent'
              }}
            >
              <span style={{ fontSize: '16px', flexShrink: 0 }}>{item.icon}</span>
              <span style={{
                fontFamily:    'var(--font-body)',
                fontSize:      '14px',
                fontWeight:    active ? '600' : '400',
                color:         active ? 'var(--gold)' : 'var(--gray-light)',
                letterSpacing: '0.3px',
              }}>
                {item.label}
              </span>
              {active && (
                <div style={{
                  marginLeft:   'auto',
                  width:        '6px',
                  height:       '6px',
                  borderRadius: '50%',
                  background:   'var(--gold)',
                  flexShrink:   0,
                }} />
              )}
            </Link>
          )
        })}
      </nav>

      <div className="divider" style={{ margin: '0 12px', flexShrink: 0 }} />

      {/* ── Footer ── */}
      <div style={{
        padding:       '16px 12px',
        flexShrink:    0,
        display:       'flex',
        flexDirection: 'column',
        gap:           '6px',
      }}>
        {role === 'scanner' && minsLeft !== null && (
          <div style={{
            padding: '8px 12px',
            borderRadius: '8px',
            background: remainingSec < 300 ? 'rgba(239,68,68,0.1)' : 'rgba(245,158,11,0.08)',
            border: `1px solid ${remainingSec < 300 ? 'rgba(239,68,68,0.3)' : 'rgba(245,158,11,0.22)'}`,
            color: remainingSec < 300 ? '#f87171' : 'var(--gold)',
            fontSize: '11px',
            fontWeight: '600',
            textAlign: 'center',
          }}>
            ⏱️ Auto-logout in {minsLeft}:{secsLeft}
          </div>
        )}

        {/* Hide client site link for scanner */}
        {role !== 'scanner' && (
          <a
            href="https://faisalabadtimes.vercel.app"
            target="_blank"
            rel="noreferrer"
            style={{
              display:        'flex',
              alignItems:     'center',
              gap:            '10px',
              padding:        '10px 14px',
              borderRadius:   '8px',
              textDecoration: 'none',
              border:         '1px solid transparent',
              transition:     'all 0.15s',
            }}
            onMouseEnter={e => {
              e.currentTarget.style.background  = 'rgba(255,255,255,0.04)'
              e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'
            }}
            onMouseLeave={e => {
              e.currentTarget.style.background  = 'transparent'
              e.currentTarget.style.borderColor = 'transparent'
            }}
          >
            <span style={{ fontSize: '14px' }}>🌐</span>
            <span style={{ color: 'var(--gray-mid)', fontSize: '13px' }}>View Client Site</span>
            <span style={{ marginLeft: 'auto', color: 'var(--gray-dark)', fontSize: '11px' }}>↗</span>
          </a>
        )}

        <button
          onClick={handleLogout}
          style={{
            display:        'flex',
            alignItems:     'center',
            gap:            '10px',
            padding:        '10px 14px',
            borderRadius:   '8px',
            background:     'transparent',
            border:         '1px solid transparent',
            cursor:         'pointer',
            width:          '100%',
            transition:     'all 0.15s',
          }}
          onMouseEnter={e => {
            e.currentTarget.style.background  = 'rgba(239,68,68,0.08)'
            e.currentTarget.style.borderColor = 'rgba(239,68,68,0.2)'
          }}
          onMouseLeave={e => {
            e.currentTarget.style.background  = 'transparent'
            e.currentTarget.style.borderColor = 'transparent'
          }}
        >
          <span style={{ fontSize: '14px' }}>🚪</span>
          <span style={{ color: '#f87171', fontSize: '13px', fontWeight: '500' }}>Logout</span>
        </button>
      </div>
    </aside>
  )
}