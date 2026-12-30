import MyTickets from './pages/MyTickets'
/** Midnight Circuit app shell: static public pages with shared navigation and footer. */
import { Routes, Route, useLocation } from 'react-router-dom'
import { useEffect }                  from 'react'
import { initAnalytics, trackPageView } from './lib/analytics'
import Navbar                          from './components/Navbar'
import Footer                          from './components/Footer'
import Home                            from './pages/Home'
import HowItWorks                      from './pages/HowItWorks'
import Events                          from './pages/Events'
import EventDetail                     from './pages/EventDetail'
import EventDetailWhatsApp             from './pages/EventDetailWhatsApp'
import PaymentSuccess                  from './pages/PaymentSuccess'
import Portfolio                       from './pages/Portfolio'
import BookMeeting                     from './pages/BookMeeting'
import Privacy                         from './pages/Privacy'
import Terms                           from './pages/Terms'

function ScrollToTop() {
  const { pathname } = useLocation()

  useEffect(() => {
    initAnalytics()
  }, [])

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    trackPageView(pathname)
  }, [pathname])

  return null
}

export default function App() {
  return (
    <div className="ft-app-shell">
      <ScrollToTop />
      <Navbar />

      <main className="ft-app-main">
        <Routes>
          <Route path="/my-tickets" element={<MyTickets />} />
          <Route path="/"                  element={<Home />} />
          <Route path="/how-it-works"      element={<HowItWorks />} />
          <Route path="/events"            element={<Events />} />
          <Route path="/events/:id"          element={<EventDetailWhatsApp />} />
          <Route path="/events/:id/whatsapp" element={<EventDetailWhatsApp />} />
          <Route path="/payment-success"   element={<PaymentSuccess />} />
          <Route path="/portfolio"         element={<Portfolio />} />
          <Route path="/book-meeting"      element={<BookMeeting />} />
          <Route path="/privacy"           element={<Privacy />} />
          <Route path="/terms"             element={<Terms />} />

          {/* 404 fallback */}
          <Route path="*" element={
            <div style={{
              display:        'flex',
              flexDirection:  'column',
              alignItems:     'center',
              justifyContent: 'center',
              minHeight:      '60vh',
              gap:            '16px'
            }}>
              <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '80px', color: 'var(--gold)' }}>
                404
              </h1>
              <p style={{ color: 'var(--gray-light)' }}>Page not found</p>
              <a href="/" className="btn-gold">Go Home</a>
            </div>
          } />
        </Routes>
      </main>

      <Footer />
    </div>
  )
}
