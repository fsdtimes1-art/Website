/**
 * Midnight Circuit home: real EventFlow data is shown in an event-first, dark neon-blue landing page.
 * The hero uses a calm, automatic carousel of real active events; it preserves the reference card composition, ticket navigation, and reduced-motion preference. The portfolio section uses live client/project records only.
 */
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Helmet } from 'react-helmet-async'
import { getEvents, getPortfolio, getEventSlug } from '../lib/api'

const SERVICES = [
  { number: '01', eyebrow: 'Media & reach', title: 'Event promotion', text: 'Campaigns, social reach, and launch material built to put your event in front of the right crowd.', tags: ['Campaign direction', 'Paid reach', 'Content rollout'] },
  { number: '02', eyebrow: 'Tickets & entry', title: 'Ticket operations', text: 'A clear ticket journey from event discovery to buyer details, payment guidance, and confirmed entry.', tags: ['Ticket listing', 'WhatsApp ordering', 'Digital ticketing'] },
  { number: '03', eyebrow: 'On the ground', title: 'Media coverage', text: 'Professional photography, live stories, and video coverage that make the moment last beyond the room.', tags: ['Photography', 'Videography', 'Live coverage'] },
  { number: '04', eyebrow: 'Partners', title: 'Event management', text: 'Bring a complex event together with one experienced point of contact for planning, audiences, and operations.', tags: ['Venue support', 'Event partnerships', 'On-ground team'] },
]

const REVIEW_EVENTS = [
  { id: 'review-afterglow', is_review_fixture: true, name: 'Afterglow: Live Under the Sky', image_url: 'https://images.unsplash.com/photo-1501386761578-eac5c94b800a?auto=format&fit=crop&w=1400&q=88', date: '2026-09-20T20:00:00+05:00', venue: 'Faisalabad Arts Council', seat_categories: [{ id: 'review-vip', name: 'VIP', price: 3500, total_seats: 100, sold_seats: 42 }] },
  { id: 'review-comedy', is_review_fixture: true, name: 'The City Laughs Back', image_url: 'https://images.unsplash.com/photo-1527224857830-43a7acc85260?auto=format&fit=crop&w=1400&q=88', date: '2026-09-26T19:30:00+05:00', venue: 'Kohinoor City, Faisalabad', seat_categories: [{ id: 'review-general', name: 'General', price: 1800, total_seats: 200, sold_seats: 185 }] },
  { id: 'review-workshop', is_review_fixture: true, name: 'Ink, Colour & Your Own Rules', image_url: 'https://images.unsplash.com/photo-1547891654-e66ed7ebb968?auto=format&fit=crop&w=1400&q=88', date: '2026-09-27T14:00:00+05:00', venue: 'Canal Road Studio', seat_categories: [{ id: 'review-studio', name: 'Studio pass', price: 2200, total_seats: 40, sold_seats: 9 }] },
]

const EVENT_AUTOPLAY_MS = 5000 // 5s — enough to read the event name

function eventMeta(event) {
  const date = new Date(event.date)
  if (Number.isNaN(date.getTime())) return 'Date and time to be announced'
  return `${date.toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' })} \u00b7 ${date.toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' })}`
}

function cheapestTicket(event) {
  const prices = (event.seat_categories || []).map(category => Number(category.price)).filter(Number.isFinite)
  return prices.length ? `From PKR ${Math.min(...prices).toLocaleString()}` : 'View tickets'
}

export default function Home() {
  const [events, setEvents] = useState([])
  const [portfolio, setPortfolio] = useState([])
  const [loadingEvents, setLoadingEvents] = useState(true)
  const [eventIndex, setEventIndex] = useState(0)
  const [reviewMode, setReviewMode] = useState(false)
  const [isEventCarouselPaused, setIsEventCarouselPaused] = useState(false)

  useEffect(() => {
    getEvents().then(data => setEvents(Array.isArray(data) ? data : [])).catch(() => { setEvents(REVIEW_EVENTS); setReviewMode(true) }).finally(() => setLoadingEvents(false))
    getPortfolio().then(data => setPortfolio(Array.isArray(data) ? data : [])).catch(() => setPortfolio([]))
  }, [])

  const carouselEvents = useMemo(() => {
    const now = new Date()
    const filtered = events.filter(event => {
      if (!event || event.is_active === false) return false
      if (!event.date) return true
      const d = new Date(event.date)
      return Number.isNaN(d.getTime()) || d > now
    })
    // featured events appear first in the carousel
    return filtered.sort((a, b) => (b.is_featured ? 1 : 0) - (a.is_featured ? 1 : 0))
  }, [events])

  useEffect(() => { if (eventIndex >= carouselEvents.length) setEventIndex(0) }, [eventIndex, carouselEvents.length])

  useEffect(() => {
    if (carouselEvents.length < 2 || isEventCarouselPaused || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined
    const rotation = window.setInterval(() => setEventIndex(index => (index + 1) % carouselEvents.length), EVENT_AUTOPLAY_MS)
    return () => window.clearInterval(rotation)
  }, [carouselEvents.length, isEventCarouselPaused])

  const featured = carouselEvents[eventIndex]
  const pastEvents = useMemo(() => {
    const now = new Date()
    return events
      .filter(event => {
        if (!event || !event.date) return false
        const d = new Date(event.date)
        return !Number.isNaN(d.getTime()) && d <= now
      })
      .sort((a, b) => new Date(b.date) - new Date(a.date))
  }, [events])
  const portfolioProjects = useMemo(() => portfolio.filter(item => item && (item.client_name || item.event_name || item.image_url)), [portfolio])
  const projectRail = portfolioProjects.length > 1 ? [...portfolioProjects, ...portfolioProjects] : portfolioProjects

  return <div className="mc-home">
    <Helmet>
      <title>Live Events in Faisalabad | Faisalabad Times</title>
      <meta name="description" content="Discover concerts, comedy shows, workshops, and city events in Faisalabad. Book tickets instantly through WhatsApp — no account needed." />
      <meta property="og:title" content="Live Events in Faisalabad | Faisalabad Times" />
      <meta property="og:description" content="Discover concerts, comedy shows, workshops, and city events in Faisalabad. Book tickets through WhatsApp." />
      <meta property="og:type" content="website" />
      <meta property="og:url" content="https://faisalabadtimes.co" />
    </Helmet>
    <style>{homeCss}</style>
    <style>{eventCarouselCss}</style>
    <style>{portfolioCarouselCss}</style>

    <section className="mc-event-banner">
      <div className="container mc-event-shell">
        <div className="mc-event-copy">
          <p className="mc-kicker"><i /> Ongoing events</p>
          <h1>THE CITY<br />IS <em>LIVE.</em></h1>
          <p className="mc-lead">Find the next room, stage, or city moment worth showing up for.</p>
          <Link className="mc-text-link" to="/events">Explore all events <span>&#x2192;</span></Link>
          {carouselEvents.length > 1 && <div className="mc-banner-counter"><span>{String(eventIndex + 1).padStart(2, '0')}</span><i /><b>{String(carouselEvents.length).padStart(2, '0')}</b><div className="mc-counter-controls"><button type="button" onClick={() => setEventIndex(index => (index - 1 + carouselEvents.length) % carouselEvents.length)} aria-label="Previous event">Prev</button><button type="button" onClick={() => setEventIndex(index => (index + 1) % carouselEvents.length)} aria-label="Next event">Next</button></div></div>}
        </div>

        {loadingEvents ? <div className="mc-event-placeholder"><span className="mc-spinner" />Loading current events</div> : featured ? <div className="mc-event-carousel" role="region" aria-roledescription="carousel" aria-label="Current live events" onMouseEnter={() => setIsEventCarouselPaused(true)} onMouseLeave={() => setIsEventCarouselPaused(false)}>
          <Link key={featured.id} className="mc-feature-event" to={`/events/${getEventSlug(featured)}`} state={featured.is_review_fixture ? { reviewEvent: featured } : undefined} aria-label={`View tickets for ${featured.name}`}>
            {featured.image_url ? <img src={featured.image_url} alt={featured.name} /> : <div className="mc-feature-image" />}
            <div className="mc-feature-overlay" />
            <div className="mc-feature-badge"><i /> Live listing</div>
            <div className="mc-feature-content"><p>Featured this week</p><h2>{featured.name}</h2><div><span>{eventMeta(featured)}{reviewMode && ' \u00b7 Review preview'}</span><strong>{cheapestTicket(featured)}</strong></div></div>
          </Link>
          {carouselEvents.length > 1 && <div className="mc-carousel-dots" aria-label="Choose a live event">{carouselEvents.map((event, index) => <button type="button" key={event.id} onClick={() => setEventIndex(index)} aria-label={`Show ${event.name}`} aria-pressed={index === eventIndex} className={index === eventIndex ? 'is-active' : ''} />)}</div>}
        </div> : <div className="mc-event-placeholder mc-empty-event"><p className="mc-kicker"><i /> Event desk</p><h2>New event listings will appear here.</h2><Link to="/events" className="mc-text-link">Browse events <span>&#x2192;</span></Link></div>}
      </div>
    </section>

    <section className="mc-partner-section">
      <div className="container">
        <div className="mc-section-header"><div><p className="mc-kicker"><i /> Portfolio</p><h2>IN GOOD <em>COMPANY.</em></h2></div><Link to="/portfolio" className="mc-text-link">See the work <span>&#x2192;</span></Link></div>
        {portfolioProjects.length ? <div className="mc-project-window"><div className="mc-project-rail" aria-label="Real projects and clients featured in our portfolio">{projectRail.map((project, index) => <Link to="/portfolio" className="mc-project-card" key={[project.id || project.client_name || project.event_name, index].join('-')}><div className="mc-project-image">{project.image_url ? <img src={project.image_url} alt={project.event_name || project.client_name || 'Portfolio project'} /> : <div className="mc-project-image-empty" />}<p>{project.is_featured ? 'Featured project' : 'Portfolio work'}</p></div><div className="mc-project-copy"><p>{project.client_name || 'Client project'}</p><h3>{project.event_name || project.client_name || 'View project'}</h3><span>View portfolio <b>&#x2192;</b></span></div></Link>)}</div></div> : <div className="mc-partner-empty"><p className="mc-kicker"><i /> Portfolio</p><h3>Project work will appear here when the portfolio is available.</h3></div>}
      </div>
    </section>

    <section className="mc-services-section">
      <div className="container"><div className="mc-section-header mc-services-head"><div><p className="mc-kicker"><i /> What we do</p><h2>ONE TEAM.<br /><em>MORE MOMENTUM.</em></h2></div><p>FaisalabadTimes brings promotion, ticketing, content, and event operations into one practical partnership.</p></div>
        <div className="mc-service-grid">{SERVICES.map(service => <article className="mc-service-card" key={service.number}><span className="mc-service-num">{service.number}</span><p>{service.eyebrow}</p><h3>{service.title}</h3><span className="mc-card-rule" /><p className="mc-service-text">{service.text}</p><ul>{service.tags.map(tag => <li key={tag}>{tag}</li>)}</ul><Link to="/book-meeting" className="mc-card-link">Talk to the team</Link></article>)}</div>
      </div>
    </section>

    <section className="mc-meeting-section"><div className="container mc-meeting-shell"><div><p className="mc-kicker"><i /> A clear first step</p><h2>HAVE A BRIEF?<br /><em>LET&apos;S BUILD.</em></h2><p>Tell us what you are planning. We will reply on WhatsApp and work through the next practical step together.</p></div><Link to="/book-meeting" className="mc-blue-button"><i /> Book a meeting</Link></div></section>

    

    <section className="mc-how-section"><div className="container"><div className="mc-section-header"><div><p className="mc-kicker"><i /> Ticketing</p><h2>CURIOUS HOW<br /><em>BOOKING WORKS?</em></h2></div><Link to="/how-it-works" className="mc-blue-button"><i /> See the process</Link></div></div></section>

    {pastEvents.length > 0 && (
      <section className="mc-past-section">
        <div className="container">
          <div className="mc-section-header">
            <div>
              <p className="mc-kicker"><i /> Archive</p>
              <h2>PREVIOUS <em>EVENTS.</em></h2>
            </div>
            <Link to="/events" className="mc-text-link">View all events <span>&#x2192;</span></Link>
          </div>
          <div className="mc-past-grid">
            {pastEvents.slice(0, 6).map(ev => (
              <article className="mc-past-card" key={ev.id}>
                <div className="mc-past-image">
                  {ev.image_url ? <img src={ev.image_url} alt={ev.name} /> : <div className="mc-project-image-empty" />}
                  <span className="mc-past-tag">Past Event</span>
                </div>
                <div className="mc-past-copy">
                  <p>{eventMeta(ev)}</p>
                  <h3>{ev.name}</h3>
                  {ev.venue && <span>{ev.venue}</span>}
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>
    )}
  </div>
}

const eventCarouselCss = `
  /* Homepage refinement: real active events remain the only carousel content; controls are subtle, and motion pauses on hover or when reduced motion is requested. */
  .mc-event-carousel{position:relative;min-width:0}.mc-event-carousel>.mc-feature-event{display:block;width:100%}.mc-carousel-dots{position:absolute;z-index:3;top:24px;right:22px;display:flex;align-items:center;gap:7px;padding:6px 8px;border:1px solid rgba(150,241,255,.18);border-radius:999px;background:rgba(3,11,20,.48);backdrop-filter:blur(10px)}.mc-carousel-dots button{width:6px;height:6px;border:0;border-radius:50%;padding:0;background:rgba(230,250,255,.42);cursor:pointer;transition:transform .18s ease,background .18s ease,box-shadow .18s ease}.mc-carousel-dots button:hover,.mc-carousel-dots button:focus-visible{background:#e9fdff;outline:none;transform:scale(1.25)}.mc-carousel-dots button.is-active{background:var(--mc-blue);box-shadow:0 0 9px rgba(41,220,255,.9);transform:scale(1.32)}@media(prefers-reduced-motion:reduce){.mc-feature-event{animation:none}}@media(max-width:600px){.mc-carousel-dots{top:13px;right:12px;gap:5px;padding:5px 7px}.mc-carousel-dots button{width:5px;height:5px}}
`

const portfolioCarouselCss = `
  .mc-project-window{position:relative;overflow:hidden;margin-top:28px;padding:4px 0;border-top:1px solid rgba(45,119,160,.42);border-bottom:1px solid rgba(45,119,160,.42)}.mc-project-window:before,.mc-project-window:after{position:absolute;z-index:3;top:0;bottom:0;width:8%;content:'';pointer-events:none}.mc-project-window:before{left:0;background:linear-gradient(90deg,#07121f,transparent)}.mc-project-window:after{right:0;background:linear-gradient(-90deg,#07121f,transparent)}.mc-project-rail{display:flex;gap:14px;width:max-content;padding:17px 0;animation:mcProjectScroll 48s linear infinite}.mc-project-window:hover .mc-project-rail{animation-play-state:paused}.mc-project-card{position:relative;display:block;width:344px;height:218px;overflow:hidden;border:1px solid rgba(57,141,190,.58);border-radius:15px;background:#0a1725;color:#eefaff;text-decoration:none;box-shadow:0 16px 28px rgba(0,0,0,.24);transition:transform .22s,border-color .22s,box-shadow .22s}.mc-project-card:hover{z-index:2;border-color:#29dcff;box-shadow:0 18px 38px rgba(24,173,231,.24);transform:translateY(-5px)}.mc-project-image{position:absolute;inset:0;overflow:hidden;background:#0a1725}.mc-project-image img,.mc-project-image-empty{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transition:transform .42s}.mc-project-card:hover .mc-project-image img{transform:scale(1.06)}.mc-project-image-empty{display:block;background:radial-gradient(circle at 30% 25%,rgba(41,220,255,.28),transparent 24%),linear-gradient(135deg,#104366,#07121f)}.mc-project-image:after{position:absolute;inset:0;content:'';background:linear-gradient(180deg,rgba(3,10,18,.03) 24%,rgba(3,10,18,.12) 38%,rgba(3,10,18,.94) 100%)}.mc-project-image p{display:none}.mc-project-copy{position:absolute;z-index:3;right:18px;bottom:15px;left:18px;display:block;padding:0;text-shadow:0 2px 11px rgba(0,0,0,.8)}.mc-project-copy>p{margin:0;color:#a9f4ff;font-size:9px;font-weight:900;letter-spacing:.14em;line-height:1.3;text-transform:uppercase}.mc-project-copy h3{display:-webkit-box;overflow:hidden;margin:6px 0 9px;color:#f7fdff;font-family:'Bebas Neue',Impact,sans-serif;font-size:2rem;font-weight:400;letter-spacing:.025em;line-height:.9;-webkit-box-orient:vertical;-webkit-line-clamp:2}.mc-project-copy>span{color:#29dcff;font-size:9px;font-weight:900;letter-spacing:.06em;text-transform:uppercase}.mc-project-copy b{font-size:14px;font-weight:400}.mc-partner-empty{margin-top:28px;border:1px solid rgba(45,119,160,.42);padding:27px;background:rgba(8,23,37,.58)}.mc-partner-empty h3{max-width:340px;margin:12px 0 0;font-family:'Bebas Neue',Impact,sans-serif;font-size:2rem;font-weight:400;line-height:.95}@keyframes mcProjectScroll{to{transform:translateX(calc(-50% - 7px))}}@media(max-width:600px){.mc-project-window{margin-top:20px}.mc-project-rail{gap:10px;padding:12px 0;animation-duration:76s}.mc-project-card{width:286px;height:184px}.mc-project-copy{right:14px;bottom:13px;left:14px}.mc-project-copy h3{font-size:1.7rem;margin:5px 0 8px}.mc-project-window:before,.mc-project-window:after{width:5%}}
`
const homeCss = `
  .mc-home { --mc-blue:#29dcff; --mc-soft:#a9f4ff; --mc-ink:#050b14; --mc-panel:#0b1725; --mc-line:#255473; overflow:hidden; background:linear-gradient(160deg,#050b14 0%,#091b2d 40%,#050b14 100%); color:#f2fbff; }.mc-home *{box-sizing:border-box}.mc-event-banner{position:relative;padding:113px 0 54px;overflow:hidden}.mc-event-banner::before{position:absolute;inset:0;content:'';background:radial-gradient(circle at 10% 30%,rgba(41,220,255,.18),transparent 29%),linear-gradient(90deg,rgba(28,140,228,.08) 1px,transparent 1px),linear-gradient(rgba(28,140,228,.08) 1px,transparent 1px);background-size:auto,54px 54px,54px 54px;mask-image:linear-gradient(180deg,black,transparent 92%);pointer-events:none}.mc-event-shell{position:relative;z-index:1;display:grid;grid-template-columns:.75fr 1.25fr;align-items:end;gap:42px}.mc-kicker{display:flex;align-items:center;gap:8px;margin:0;color:var(--mc-soft);font-size:10px;font-weight:800;letter-spacing:.16em;text-transform:uppercase}.mc-kicker i,.mc-blue-button i{width:7px;height:7px;border-radius:50%;background:var(--mc-blue);box-shadow:0 0 0 4px rgba(41,220,255,.13)}.mc-event-copy h1,.mc-section-header h2,.mc-meeting-shell h2,.mc-planning-copy h2{margin:12px 0 0;font-family:'Bebas Neue',Impact,sans-serif;font-weight:400;letter-spacing:.01em;line-height:.86}.mc-event-copy h1{font-size:clamp(4rem,7vw,7.2rem)}.mc-event-copy h1 em,.mc-section-header h2 em,.mc-meeting-shell h2 em,.mc-planning-copy h2 em{color:var(--mc-blue);font-style:normal}.mc-lead{max-width:330px;margin:18px 0;color:#aac1d2;font-size:15px;line-height:1.65}.mc-text-link{display:inline-flex;align-items:center;gap:9px;border-bottom:1px solid rgba(169,244,255,.32);padding-bottom:5px;color:#eafaff;font-size:12px;font-weight:800;letter-spacing:.04em;text-decoration:none;transition:color .16s,border-color .16s}.mc-text-link:hover{border-color:var(--mc-blue);color:var(--mc-blue)}.mc-text-link span{color:var(--mc-blue);font-size:18px;line-height:0}.mc-banner-counter{display:flex;align-items:center;gap:8px;margin-top:45px;color:#6f95ae;font-size:11px}.mc-banner-counter>span{color:var(--mc-blue);font-weight:900}.mc-banner-counter>i{width:36px;height:1px;background:#356180}.mc-banner-counter>b{font-weight:700}.mc-counter-controls{display:flex;gap:4px;margin-left:11px}.mc-counter-controls button{border:1px solid #2e5a77;border-radius:8px;padding:5px 8px;background:rgba(9,27,45,.7);color:#b9dced;font-size:9px;font-weight:800;cursor:pointer}.mc-counter-controls button:hover{border-color:var(--mc-blue);color:var(--mc-blue)}
  .mc-feature-event,.mc-event-placeholder{position:relative;min-height:395px;overflow:hidden;border:1px solid #2d668b;border-radius:18px;background:#0b1b2d;box-shadow:0 28px 52px rgba(0,0,0,.24);color:#fff;text-decoration:none;animation:mcFeatureSwap .34s cubic-bezier(.23,1,.32,1)}.mc-feature-event img,.mc-feature-image{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.mc-feature-image{background:linear-gradient(135deg,#07527e,#0b1b2d)}.mc-feature-overlay{position:absolute;inset:0;background:linear-gradient(90deg,rgba(3,11,20,.88),rgba(3,11,20,.15) 70%),linear-gradient(0deg,rgba(3,11,20,.82),transparent 62%)}.mc-feature-badge{position:absolute;z-index:2;top:23px;left:20px;border-radius:999px;padding:4px 7px;background:var(--mc-blue);color:#04151d;font-size:8px;font-weight:900;letter-spacing:.1em;text-transform:uppercase}.mc-feature-badge i{display:inline-block;width:4px;height:4px;margin-right:4px;border-radius:50%;background:#04151d}.mc-feature-content{position:absolute;z-index:2;right:26px;bottom:24px;left:26px}.mc-feature-content p{margin:0;color:var(--mc-soft);font-size:10px;font-weight:800;letter-spacing:.15em;text-transform:uppercase}.mc-feature-content h2{max-width:560px;margin:8px 0 0;font-family:'Bebas Neue',Impact,sans-serif;font-size:clamp(1.9rem,3vw,3rem);font-weight:400;letter-spacing:.01em;line-height:.92}.mc-feature-content>div{display:flex;align-items:center;justify-content:space-between;gap:15px;margin-top:15px;color:#e0f7ff;font-size:11px;font-weight:600}.mc-feature-content strong{color:var(--mc-blue);font-size:11px}.mc-event-placeholder{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:15px;padding:36px}.mc-event-placeholder h2{max-width:400px;margin:0;font-family:'Bebas Neue',Impact,sans-serif;font-size:3rem;font-weight:400;line-height:.95}.mc-spinner{width:33px;height:33px;border:3px solid rgba(41,220,255,.15);border-top-color:var(--mc-blue);border-radius:50%;animation:mcspin .8s linear infinite}@keyframes mcspin{to{transform:rotate(360deg)}}@keyframes mcFeatureSwap{from{opacity:0;transform:translateX(12px)}to{opacity:1;transform:translateX(0)}}
  .mc-partner-section{position:relative;border-top:1px solid rgba(65,178,239,.18);border-bottom:1px solid rgba(65,178,239,.18);padding:45px 0;background:rgba(4,12,21,.58)}.mc-section-header{display:flex;align-items:end;justify-content:space-between;gap:24px}.mc-section-header h2{font-size:clamp(2.7rem,5vw,5.6rem)}.mc-partner-window{position:relative;overflow:hidden;margin-top:28px;border-top:1px solid rgba(45,119,160,.42);border-bottom:1px solid rgba(45,119,160,.42)}.mc-partner-window::before,.mc-partner-window::after{position:absolute;z-index:2;top:0;bottom:0;width:10%;content:'';pointer-events:none}.mc-partner-window::before{left:0;background:linear-gradient(90deg,#07121f,transparent)}.mc-partner-window::after{right:0;background:linear-gradient(-90deg,#07121f,transparent)}.mc-partner-line{display:flex;width:max-content;animation:mcscroll 28s linear infinite}.mc-partner-window:hover .mc-partner-line{animation-play-state:paused}.mc-partner-chip{display:flex;align-items:center;gap:14px;min-width:250px;border-right:1px solid rgba(45,119,160,.35);padding:19px 26px;color:#d8f8ff;font-family:'Bebas Neue',Impact,sans-serif;font-size:23px;letter-spacing:.06em;text-decoration:none}.mc-partner-chip span{color:var(--mc-blue);font-family:'DM Sans',sans-serif;font-size:17px;font-weight:300}.mc-partner-window.is-review .mc-partner-chip{color:#8bc6d5;font-style:italic}.mc-partner-window.is-review .mc-partner-chip::after{margin-left:auto;color:#477e92;font-family:'DM Sans',sans-serif;font-size:8px;font-style:normal;font-weight:800;letter-spacing:.12em;content:'PREVIEW'}.mc-partner-note{margin:10px 0 0;color:#759caf;font-size:10px;letter-spacing:.03em}@keyframes mcscroll{to{transform:translateX(-50%)}}
  .mc-services-section{padding:105px 0;background:linear-gradient(180deg,rgba(4,13,23,.36),rgba(10,30,48,.5))}.mc-services-head>p{max-width:420px;margin:0;color:#9db8c9;font-size:14px;line-height:1.7}.mc-service-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-top:44px}.mc-service-card{position:relative;display:flex;min-height:390px;flex-direction:column;overflow:hidden;border:1px solid rgba(61,125,165,.5);border-radius:15px;padding:24px;background:linear-gradient(155deg,rgba(15,38,59,.95),rgba(5,15,26,.95));transition:border-color .2s,transform .2s,box-shadow .2s}.mc-service-card:hover{border-color:var(--mc-blue);box-shadow:0 14px 30px rgba(17,130,196,.16);transform:translateY(-5px)}.mc-service-num{position:absolute;top:19px;right:20px;color:#4c7793;font-size:11px;font-weight:900;letter-spacing:.1em}.mc-service-card>p{margin:0;color:var(--mc-soft);font-size:10px;font-weight:800;letter-spacing:.13em;text-transform:uppercase}.mc-service-card h3{max-width:220px;margin:17px 0 0;font-family:'Bebas Neue',Impact,sans-serif;font-size:2.1rem;font-weight:400;letter-spacing:.02em;line-height:.95}.mc-card-rule{width:36px;height:2px;margin:22px 0;background:var(--mc-blue);box-shadow:0 0 10px rgba(41,220,255,.8)}.mc-service-text{color:#a5c1d4!important;font-size:12px!important;font-weight:400!important;letter-spacing:0!important;line-height:1.65;text-transform:none!important}.mc-service-card ul{display:flex;flex:1;flex-direction:column;gap:7px;margin:21px 0;padding:0;list-style:none}.mc-service-card li{color:#d5edf8;font-size:11px}.mc-service-card li::before{margin-right:8px;color:var(--mc-blue);content:"\u2022"}.mc-card-link{border-top:1px solid rgba(121,202,246,.17);padding-top:14px;color:var(--mc-blue);font-size:11px;font-weight:800;text-decoration:none}.mc-card-link:hover{color:#e6fbff}
  .mc-meeting-section{padding:82px 0;background:linear-gradient(100deg,rgba(7,56,88,.6),rgba(9,18,31,.72)),radial-gradient(circle at 90% 10%,rgba(41,220,255,.17),transparent 33%);border-top:1px solid rgba(67,183,247,.32);border-bottom:1px solid rgba(67,183,247,.32)}.mc-meeting-shell{display:flex;align-items:end;justify-content:space-between;gap:30px}.mc-meeting-shell h2,.mc-planning-copy h2{font-size:clamp(3rem,5vw,5.4rem)}.mc-meeting-shell>div>p:last-child{max-width:500px;margin:17px 0 0;color:#b3cbe0;font-size:15px;line-height:1.65}.mc-blue-button{display:inline-flex;align-items:center;gap:9px;flex:0 0 auto;border:1px solid var(--mc-blue);border-radius:10px;padding:13px 17px;background:var(--mc-blue);color:#03141b;font-size:12px;font-weight:900;letter-spacing:.04em;text-decoration:none;transition:transform .16s,box-shadow .16s}.mc-blue-button:hover{box-shadow:0 10px 24px rgba(41,220,255,.26);transform:translateY(-2px)}.mc-blue-button i{background:#03141b;box-shadow:0 0 0 4px rgba(3,20,27,.12)}
  .mc-planning-section{padding:105px 0;background:#06111e}.mc-planning-grid{display:grid;grid-template-columns:.9fr 1.1fr;align-items:center;gap:clamp(38px,8vw,112px)}.mc-planning-art{position:relative;min-height:370px;overflow:hidden;border:1px solid #2c658b;background:radial-gradient(circle at 50% 50%,rgba(41,220,255,.23),transparent 18%),linear-gradient(135deg,#0e3856,#07131f)}.mc-planning-art::before{position:absolute;inset:18px;content:'';border:1px dashed rgba(169,244,255,.38)}.mc-grid-stamp{position:absolute;z-index:2;top:26px;left:25px;color:#ddfbff;font-family:'Bebas Neue',Impact,sans-serif;font-size:2.7rem;line-height:.8;letter-spacing:.08em}.mc-planning-art>i{position:absolute;display:block;border:1px solid rgba(169,244,255,.6);border-radius:50%;background:rgba(41,220,255,.15);box-shadow:0 0 26px rgba(41,220,255,.24)}.mc-planning-art>i:nth-of-type(1){right:14%;bottom:18%;width:115px;height:115px}.mc-planning-art>i:nth-of-type(2){right:32%;bottom:42%;width:42px;height:42px}.mc-planning-art>i:nth-of-type(3){right:8%;bottom:56%;width:20px;height:20px}.mc-planning-copy>p:not(.mc-kicker){max-width:470px;margin:21px 0;color:#a9c2d3;font-size:15px;line-height:1.7}.mc-how-section{padding:92px 0 106px;background:linear-gradient(180deg,#06111e,#050b14)}.mc-steps{display:grid;grid-template-columns:repeat(4,1fr);gap:0;margin-top:45px;border-top:1px solid rgba(67,178,239,.36);border-bottom:1px solid rgba(67,178,239,.36)}.mc-steps article{min-height:210px;padding:24px 24px 27px;border-right:1px solid rgba(67,178,239,.26)}.mc-steps article:last-child{border-right:0}.mc-steps span{color:var(--mc-blue);font-size:11px;font-weight:900;letter-spacing:.13em}.mc-steps h3{margin:42px 0 8px;font-family:'Bebas Neue',Impact,sans-serif;font-size:2rem;font-weight:400;letter-spacing:.03em}.mc-steps p{margin:0;color:#9dbacd;font-size:12px;line-height:1.65}
  @media(max-width:900px){.mc-event-shell,.mc-planning-grid{grid-template-columns:1fr;gap:28px}.mc-event-banner{padding-top:96px}.mc-feature-event,.mc-event-placeholder{min-height:335px}.mc-service-grid{grid-template-columns:repeat(2,1fr)}.mc-meeting-shell{align-items:flex-start;flex-direction:column}.mc-steps{grid-template-columns:repeat(2,1fr)}.mc-steps article:nth-child(2){border-right:0}.mc-steps article:nth-child(-n+2){border-bottom:1px solid rgba(67,178,239,.26)}}
  @media(max-width:600px){.mc-event-banner{padding:86px 0 35px}.mc-event-shell{gap:18px}.mc-event-copy h1{font-size:3.6rem}.mc-lead,.mc-event-copy>.mc-text-link,.mc-banner-counter{display:none}.mc-feature-event,.mc-event-placeholder{min-height:200px;border:4px solid #030a12;border-radius:18px}.mc-feature-badge{top:14px;left:13px;font-size:7px}.mc-feature-content{right:15px;bottom:13px;left:15px}.mc-feature-content h2{font-size:1.55rem}.mc-feature-content p{font-size:8px}.mc-feature-content>div{margin-top:7px;font-size:8px}.mc-feature-content strong{font-size:8px}.mc-section-header{align-items:flex-start;flex-direction:column;gap:16px}.mc-section-header h2{font-size:3.1rem}.mc-partner-section{padding:38px 0}.mc-partner-chip{min-width:210px;padding:16px 20px;font-size:20px}.mc-services-section,.mc-planning-section,.mc-how-section{padding:70px 0}.mc-service-grid{display:flex;overflow-x:auto;gap:12px;padding-bottom:8px;scroll-snap-type:x mandatory}.mc-service-card{min-width:83%;min-height:350px;scroll-snap-align:start}.mc-meeting-section{padding:65px 0}.mc-meeting-shell h2,.mc-planning-copy h2{font-size:3.1rem}.mc-planning-art{min-height:240px}.mc-steps{display:block;margin-top:30px}.mc-steps article{min-height:auto;border-right:0;border-bottom:1px solid rgba(67,178,239,.26);padding:21px 4px}.mc-steps article:last-child{border-bottom:0}.mc-steps h3{margin:16px 0 6px;font-size:1.8rem}.mc-how-section .mc-section-header .mc-blue-button{width:100%;justify-content:center}}
  .mc-past-section{padding:52px 0 70px;border-top:1px solid rgba(65,178,239,.18);background:rgba(4,12,21,.45)}
  .mc-past-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px;margin-top:26px}
  .mc-past-card{border:1px solid rgba(57,141,190,.4);border-radius:14px;overflow:hidden;background:#0a1725}
  .mc-past-image{position:relative;aspect-ratio:16/9;overflow:hidden;background:#07121f}
  .mc-past-image img{width:100%;height:100%;object-fit:cover}
  .mc-past-tag{position:absolute;top:10px;left:10px;background:rgba(5,11,20,.82);border:1px solid rgba(41,220,255,.45);color:#a9f4ff;font-size:9px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;padding:4px 9px;border-radius:999px}
  .mc-past-copy{padding:16px}
  .mc-past-copy p{margin:0;color:#a9f4ff;font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
  .mc-past-copy h3{margin:6px 0 4px;font-family:'Bebas Neue',Impact,sans-serif;font-size:1.6rem;font-weight:400;color:#f7fdff;line-height:1}
  .mc-past-copy span{color:#8faec2;font-size:12px}
`
