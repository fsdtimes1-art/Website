import { Routes, Route, Navigate, useNavigate } from 'react-router-dom'
import { useEffect, useState }                    from 'react'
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
import OnSpotBilling  from './pages/OnSpotBilling'
import AccessKeys     from './pages/AccessKeys'
import AuditLogs      from './pages/AuditLogs'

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
  const [sidebarOpen, setSidebarOpen] = useState(false)

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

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

      <main style={{
        flex:       1,
        marginLeft: 'var(--sidebar-w)',
        minHeight:  '100vh',
        background: 'var(--black)',
        overflow:   'auto',
      }}>
        <div className="mobile-topbar">
          <button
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

        {children}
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
      <Route path="/on-spot-billing" element={
        <RequireAuth><AdminShell><OnSpotBilling /></AdminShell></RequireAuth>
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