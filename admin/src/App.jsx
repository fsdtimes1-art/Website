import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Fragment, useEffect, useState }                    from 'react'
import { getStoredKey, getStoredRole, getStoredLoginAt, clearStoredKey } from './lib/api'
import Sidebar        from './components/Sidebar'
import Login          from './pages/Login'
import Dashboard      from './pages/Dashboard'
import Events         from './pages/Events'
import EventForm      from './pages/EventForm'
import Purchases      from './pages/Purchases'
import ScanTicket     from './pages/ScanTicket'
import Portfolio      from './pages/Portfolio'
import PhysicalTickets from './pages/PhysicalTickets'
import EventPasses    from './pages/EventPasses'
import AccessKeys     from './pages/AccessKeys'
import AuditLogs      from './pages/AuditLogs'
import VenueGate      from './pages/VenueGate'
import Promotions     from './pages/Promotions'

const SCANNER_SESSION_MS = 60 * 60 * 1000 // 1 hour

function SessionGuard() {
  const navigate = useNavigate()

  useEffect(() => {
    function checkExpiry() {
      const role = getStoredRole()
      if (role !== 'scanner') return

      const loginAt = getStoredLoginAt()
      if (!loginAt) return

      if (Date.now() - loginAt >= SCANNER_SESSION_MS) {
        clearStoredKey()
        navigate('/login', { replace: true })
      }
    }

    checkExpiry()
    const id = setInterval(checkExpiry, 15000)
    return () => clearInterval(id)
  }, [navigate])

  return null
}

function RequireAuth({ children }) {
  const key = getStoredKey()
  if (!key) return <Navigate to="/login" replace />
  return children
}

function RequireAdmin({ children }) {
  const role = getStoredRole()
  if (role === 'scanner') return <Navigate to="/scan" replace />
  return children
}

function AdminShell({ children }) {
  const location = useLocation()
  const [compact,setCompact] = useState(()=>localStorage.getItem('ft_compact')==='1')
  function toggleCompact() {
    localStorage.setItem('ft_compact', compact ? '0' : '1')
    setCompact(!compact)
  }
  const [sidebarOpen, setSidebarOpen] = useState(false)

  return (
    <div className={compact ? "compact-shell" : ""} style={{ display: 'flex', minHeight: '100vh' }}>
      <Sidebar compact={compact} toggleCompact={toggleCompact} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          style={{
            position:   'fixed',
            inset:      0,
            background: 'rgba(0,0,0,0.6)',
            zIndex:     40,
            display:    'none',
          }}
          className="sidebar-overlay"
        />
      )}

      <main className="workspace" style={{
        flex:       1,
        marginLeft: 'var(--sidebar-w)',
        minHeight:  '100vh',
        background: 'var(--black)',
        overflow:   'auto',
      }}>
        <div className="mobile-topbar">
          <button
            aria-label="Open navigation" aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen(true)}
            style={{
              background:     'transparent',
              border:         '1px solid rgba(255,255,255,0.1)',
              borderRadius:   '6px',
              color:          'var(--white)',
              fontSize:       '18px',
              width:          '36px',
              height:         '36px',
              cursor:         'pointer',
              display:        'flex',
              alignItems:     'center',
              justifyContent: 'center',
            }}
          >
            ☰
          </button>
          <span style={{
            fontFamily:    'var(--font-display)',
            fontSize:      '18px',
            letterSpacing: '3px',
            color:         'var(--gold)',
          }}>
            FSD<span style={{ color: 'var(--white)' }}>TIMES</span>
          </span>
          <div style={{ width: 36 }} />
        </div>

        {location.pathname === '/purchases' ? <Fragment key={location.key}>{children}</Fragment> : children}
      </main>
    </div>
  )
}

export default function App() {
  return (
    <>
      <SessionGuard />
      <Routes>
      <Route path="/login" element={<Login />} />

      <Route path="/" element={
        <RequireAuth><RequireAdmin><AdminShell><Dashboard /></AdminShell></RequireAdmin></RequireAuth>
      } />
      <Route path="/events" element={
        <RequireAuth><RequireAdmin><AdminShell><Events /></AdminShell></RequireAdmin></RequireAuth>
      } />
      <Route path="/events/new" element={
        <RequireAuth><RequireAdmin><AdminShell><EventForm /></AdminShell></RequireAdmin></RequireAuth>
      } />
      <Route path="/events/:id/edit" element={
        <RequireAuth><RequireAdmin><AdminShell><EventForm /></AdminShell></RequireAdmin></RequireAuth>
      } />
      <Route path="/purchases" element={
        <RequireAuth><RequireAdmin><AdminShell><Purchases /></AdminShell></RequireAdmin></RequireAuth>
      } />
      <Route path="/physical-tickets" element={
        <RequireAuth><RequireAdmin><AdminShell><PhysicalTickets /></AdminShell></RequireAdmin></RequireAuth>
      } />
      <Route path="/event-passes" element={
        <RequireAuth><RequireAdmin><AdminShell><EventPasses /></AdminShell></RequireAdmin></RequireAuth>
      } />
      <Route path="/portfolio" element={
        <RequireAuth><RequireAdmin><AdminShell><Portfolio /></AdminShell></RequireAdmin></RequireAuth>
      } />
      <Route path="/keys" element={
        <RequireAuth><RequireAdmin><AdminShell><AccessKeys /></AdminShell></RequireAdmin></RequireAuth>
      } />
      <Route path="/audit-logs" element={
        <RequireAuth><RequireAdmin><AdminShell><AuditLogs /></AdminShell></RequireAdmin></RequireAuth>
      } />
      <Route path="/venue-gate" element={
        <RequireAuth><RequireAdmin><AdminShell><VenueGate /></AdminShell></RequireAdmin></RequireAuth>
      } />
      <Route path="/promotions" element={
        <RequireAuth><RequireAdmin><AdminShell><Promotions /></AdminShell></RequireAdmin></RequireAuth>
      } />

      {/* Scan — open to both roles */}
      <Route path="/scan" element={
        <RequireAuth><AdminShell><ScanTicket /></AdminShell></RequireAuth>
      } />

      <Route path="*" element={
        <RequireAuth>
          <AdminShell>
            <div style={{
              display: 'flex', flexDirection: 'column',
              alignItems: 'center', justifyContent: 'center',
              minHeight: '80vh', gap: '16px',
            }}>
              <h1 style={{
                fontFamily: 'var(--font-display)', fontSize: '80px',
                color: 'var(--gold)', letterSpacing: '4px',
              }}>404</h1>
              <p style={{ color: 'var(--gray-light)' }}>Page not found</p>
              <a href="/" className="btn-gold">Go to Dashboard</a>
            </div>
          </AdminShell>
        </RequireAuth>
      } />
      </Routes>
    </>
  )
}