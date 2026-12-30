import {lowestPrice,activeOffer} from '../lib/pricing'
/* v4 — search, skeleton, pulse badge, countdown, SEO */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Helmet } from 'react-helmet-async'
import { getEvents, getEventSlug } from '../lib/api'


function isPast(event) {
  if (!event.date) return false
  const d = new Date(event.date)
  if (Number.isNaN(d.getTime())) return false
  return d < new Date()
}

function availability(event) {
  const categories = event.seat_categories || []
  const total = categories.reduce((sum, c) => sum + Number(c.total_seats || 0), 0)
  const sold  = categories.reduce((sum, c) => sum + Number(c.sold_seats  || 0), 0)
  return { total, sold, soldOut: total > 0 && sold >= total, almostGone: total > 0 && sold < total && total - sold <= 20 }
}

function dateDetails(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return { day: 'Date TBA', time: '' }
  return {
    day:  date.toLocaleDateString('en-PK', { timeZone:'Asia/Karachi', day: 'numeric', month: 'short' }),
    time: date.toLocaleTimeString('en-PK', { timeZone:'Asia/Karachi', hour: '2-digit', minute: '2-digit' }),
  }
}

function getCountdown(dateStr) {
  if (!dateStr) return null
  const diff = new Date(dateStr) - new Date()
  if (diff <= 0) return null
  const days  = Math.floor(diff / 86400000)
  const hours = Math.floor((diff % 86400000) / 3600000)
  const mins  = Math.floor((diff % 3600000) / 60000)
  if (days >= 7)  return `In ${days} days`
  if (days >= 1)  return `In ${days}d ${hours}h`
  if (hours >= 1) return `In ${hours}h ${mins}m`
  return `In ${mins}m`
}

function EventTicketCard({ event, index, now }) {
  const { soldOut, almostGone } = availability(event)
  const past     = isPast(event)
  const isReview = event.is_review_fixture === true
  const price = lowestPrice(event)
  const { day, time } = dateDetails(event.date)
  const countdown = !past ? getCountdown(event.date) : null

  const isClickable = !past
  const badge   = past ? 'Ended' : soldOut ? 'Sold out' : event.seat_categories?.some(c=>activeOffer(c)&&c.total_seats>c.sold_seats) ? 'Early bird' : almostGone ? 'Almost gone' : 'On sale'
  const Wrapper = isClickable ? Link : 'article'
  const props   = isClickable ? { to: `/events/${getEventSlug(event)}`, state: isReview ? { reviewEvent: event } : undefined } : {}

  return <Wrapper {...props} className={`pp-event-card ${!isClickable ? 'is-sold' : ''} ${past ? 'is-past' : ''}`}>
    {event.image_url ? <img src={event.image_url} alt={event.name} loading="lazy" /> : <div className="pp-image-fallback" />}
    <div className="pp-card-overlay" />
    <span className={`pp-card-live ${past ? 'pp-card-ended' : ''}`}>{!past && <i />} {badge}</span>
    <span className="pp-card-code">FSD // {String(index + 1).padStart(2, '0')}</span>
    <div className="pp-card-caption"><p>{[event.event_type,event.venue].filter(Boolean).join(' · ') || 'Event'}</p><h3>{event.name}</h3><div><span>&#9711; {day}{time && ` · ${time}`}</span>{countdown && <span className="pp-countdown">⏱ {countdown}</span>}</div><strong>{past ? 'Event ended' : soldOut ? 'Join waitlist' : price !== null ? `From PKR ${price.toLocaleString()}` : 'View tickets'}{isClickable && ' \u2192'}</strong></div>
  </Wrapper>
}

function SkeletonCard() {
  return <div className="pp-skeleton-card"><div className="pp-sk-img" /><div className="pp-sk-body"><div className="pp-sk-line pp-sk-short" /><div className="pp-sk-line pp-sk-long" /><div className="pp-sk-line pp-sk-med" /></div></div>
}

export default function Events() {
  const [events,     setEvents]     = useState([])
  const [loading,    setLoading]    = useState(true)
  const [error,setError] = useState(null)
  const [tab,        setTab]        = useState('live')
  const [search,     setSearch]     = useState('')
  const [now,        setNow]        = useState(Date.now())

  useEffect(() => {
    getEvents()
      .then(data => setEvents(Array.isArray(data) ? data : []))
      .catch(() => { setError('Please refresh or try again shortly.') })
      .finally(() => setLoading(false))
  }, [])

  // Tick countdown every 30s
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(t)
  }, [])

  const liveEvents    = events.filter(e => !isPast(e))
  const pastEvents    = events.filter(e =>  isPast(e))
  const baseEvents    = tab === 'past' ? pastEvents : liveEvents

  const [filters,setFilters]=useState({date:'',type:'',venue:'',price:''})
  const update=(key,value)=>setFilters(f=>({...f,[key]:value}))
  const clear=()=>{setSearch('');setFilters({date:'',type:'',venue:'',price:''})}
  const names=key=>[...new Set(baseEvents.map(e=>e[key]).filter(Boolean))].sort()
  const visibleEvents = baseEvents.filter(e=>{
    const date=new Date(e.date)
    if(filters.date&&(!Number.isFinite(+date)||new Date(+date+18000000).toISOString().slice(0,10)!==filters.date))return false
    if(filters.type&&filters.type!==e.event_type)return false
    if(filters.venue&&filters.venue!==e.venue)return false
    if(filters.price!==''&&(lowestPrice(e)==null||lowestPrice(e)>Number(filters.price)))return false
    return [e.name,e.venue,e.event_type].join(' ').toLowerCase().includes(search.trim().toLowerCase())
  }).sort((a,b)=>(tab==='past'?-1:1)*(Date.parse(a.date)-Date.parse(b.date)))
  const featured     = liveEvents.find(e => e.is_featured)
                    || liveEvents.find(e => !availability(e).soldOut)
                    || liveEvents[0]
  const featuredDate = featured ? dateDetails(featured.date) : null

  return <div className="pp-scope">
    <Helmet>
      <title>Upcoming Events in Faisalabad | Faisalabad Times</title>
      <meta name="description" content="Browse live concerts, comedy nights, workshops, and city events in Faisalabad. Book tickets instantly through WhatsApp." />
      <meta property="og:title" content="Upcoming Events | Faisalabad Times" />
      <meta property="og:description" content="Live events in Faisalabad — concerts, comedy, workshops, markets. Book via WhatsApp." />
    </Helmet>
    <style>{pulsePassEventsCss}</style>
    <section className="pp-events-hero"><div className="container pp-hero-layout"><div className="pp-heading"><p><i /> Faisalabad live desk</p><h1>Find your next <em>live moment.</em></h1><span>Explore concerts, festivals and workshops across Faisalabad.</span></div>
      {featured && <Link to={`/events/${getEventSlug(featured)}`} className="pp-feature-card" state={featured.is_review_fixture ? { reviewEvent: featured } : undefined}>{featured.image_url ? <img src={featured.image_url} alt={featured.name} /> : <div className="pp-image-fallback" />}<div className="pp-feature-wash" /><span className="pp-feature-rule" /><span className="pp-feature-badge"><i /> Featured</span><div className="pp-feature-caption"><p>Featured event</p><h2>{featured.name}</h2><span>&#9711; {featuredDate.day}{featuredDate.time && ` · ${featuredDate.time}`}</span><strong className="pp-feature-cta">Get Tickets →</strong></div></Link>}
    </div></section>

    <section className="container pp-events-shell"><div className="pp-events-rail"><span className="pp-rail-serial">FSD // EVENTS</span><div className="pp-rail-header"><div><p><i /> What&apos;s on</p><h2>Events</h2></div><span>Choose an event to view ticket options.</span></div>

      <div className="pp-tab-filter">
        <button className={tab === 'live' ? 'is-active' : ''} onClick={() => (clear(),setTab('live'))}>
          <i /> Upcoming
          {!loading && <span>{liveEvents.length}</span>}
        </button>
        <button className={tab === 'past' ? 'is-active' : ''} onClick={() => (clear(),setTab('past'))}>
          Past events
          {!loading && <span>{pastEvents.length}</span>}
        </button>
      </div>

      {/* Search bar */}
      <div className="pp-search-wrap">
        <span className="pp-search-icon">⌕</span>
        <input
          className="pp-search-input"
          type="text"
          placeholder="Search events or venues…"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        {search && <button className="pp-search-clear" onClick={() => setSearch('')}>✕</button>}
      </div>

      <div className="ft-discover">
        <label>Date · PKT<input type="date" value={filters.date} onChange={e=>update('date',e.target.value)}/></label>
        <label>Category<select value={filters.type} onChange={e=>update('type',e.target.value)}><option value="">All categories</option>{names('event_type').map(t=><option key={t}>{t}</option>)}</select></label>
        <label>Location<select value={filters.venue} onChange={e=>update('venue',e.target.value)}><option value="">All venues</option>{names('venue').map(t=><option key={t}>{t}</option>)}</select></label>
        <label>Max ticket price<input type="number" inputMode="numeric" min="0" placeholder="Any PKR" value={filters.price} onChange={e=>update('price',e.target.value)}/></label>
      </div>
      <div className="ft-filter-results"><span aria-live="polite">{visibleEvents.length} events · Base prices before fees</span><button onClick={clear}>Clear filters</button></div>
      <style>{`
        .pp-scope .pp-image-fallback{background:radial-gradient(ellipse at 84% 5%,#07637b,transparent 65%),repeating-radial-gradient(circle at 100% 0%,#143853 0 1px,#081724 2px 18px)}
        .ft-discover{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
        .ft-discover label{font-size:12px;color:#a7bdd3;display:grid;gap:7px;min-width:0}
        .ft-discover input,.ft-discover select{background:#0b1728;border:1px solid #28425c;border-radius:10px;min-width:0;width:100%;height:45px;color:#eff8ff;padding:0 10px;color-scheme:dark;font-size:14px;text-overflow:ellipsis}
        .ft-discover :focus-visible,.pp-search-input:focus-visible{outline:2px solid #58deed}
        .ft-filter-results{display:flex;align-items:center;justify-content:space-between;margin:10px 0 20px;color:#a7bdd3;font-size:12px}
        .ft-filter-results button{color:#65e9ff;background:none;border:0;cursor:pointer;padding:10px 0 10px 8px}
        .pp-scope .pp-search-wrap{margin-bottom:16px}
        @media(max-width:760px){.ft-discover{grid-template-columns:repeat(2,minmax(0,1fr))}.ft-discover input,.ft-discover select,.pp-scope .pp-search-input{font-size:16px}}
      `}</style>
      {loading && <div className="pp-card-grid">{[0,1,2,3,4,5].map(i => <SkeletonCard key={i} />)}</div>}
      {error && <div className="pp-state pp-error">Could not load events: {error}</div>}
      {!loading && !error && visibleEvents.length === 0 && (
        <div className="pp-state">
          {search ? `No events matching "${search}"` : tab === 'past' ? 'No past events to show.' : 'No upcoming events found. Try clearing the filters.'}
        </div>
      )}
      {!loading && !error && visibleEvents.length > 0 && <div className="pp-card-grid">{visibleEvents.map((event, index) => <EventTicketCard key={event.id} event={event} index={index} now={now} />)}</div>}
    </div></section>
  </div>
}

const pulsePassEventsCss = `
  .pp-scope { --pp-ink:#050b14; --pp-panel:#0c1725; --pp-panel-2:#102136; --pp-line:#244b69; --pp-blue:#29dcff; --pp-blue-soft:#a9f4ff; --pp-white:#f2fbff; --pp-muted:#9eb5c9; position:relative; min-height:calc(100vh - 84px); overflow:hidden; background:radial-gradient(circle at 12% 6%,rgba(35,146,255,.24),transparent 30%),radial-gradient(circle at 88% 34%,rgba(41,220,255,.16),transparent 28%),linear-gradient(155deg,#050b14 0%,#08192a 48%,#050b14 100%); color:var(--pp-white); font-family:'DM Sans',sans-serif; }
  .pp-scope::before { position:absolute; inset:0; z-index:0; content:''; pointer-events:none; opacity:.36; background-image:linear-gradient(rgba(65,180,255,.11) 1px,transparent 1px),linear-gradient(90deg,rgba(65,180,255,.11) 1px,transparent 1px); background-size:72px 72px; mask-image:linear-gradient(180deg,black,transparent 75%); }.pp-scope::after { position:absolute; inset:auto -15% 3% auto; width:42vw; height:42vw; content:''; border-radius:50%; background:radial-gradient(circle,rgba(36,185,255,.12),transparent 68%); filter:blur(12px); pointer-events:none; }
  .pp-scope *, .pp-scope *::before, .pp-scope *::after { box-sizing:border-box; }.pp-events-hero,.pp-events-shell { position:relative; z-index:1; }
  .pp-events-hero { position:relative; overflow:hidden; padding:104px 0 32px; }.pp-events-hero::after { position:absolute; inset:0; content:''; opacity:.28; background-image:radial-gradient(rgba(41,220,255,.8) .65px,transparent .9px); background-size:8px 8px; mask-image:linear-gradient(90deg,black,transparent 58%); pointer-events:none; }
  .pp-hero-layout { position:relative; z-index:1; display:grid; grid-template-columns:minmax(0,.8fr) minmax(410px,1.2fr); align-items:end; gap:46px; }.pp-heading>p,.pp-rail-header p { display:flex; align-items:center; gap:8px; margin:0; color:var(--pp-blue-soft); font-size:10px; font-weight:700; letter-spacing:.15em; text-transform:uppercase; }.pp-heading>p i,.pp-rail-header p i { width:7px; height:7px; border-radius:50%; background:var(--pp-blue); box-shadow:0 0 0 4px rgba(41,220,255,.14); }.pp-heading h1 { max-width:545px; margin:12px 0 0; font-family:'Bebas Neue',Impact,sans-serif; font-size:clamp(3.8rem,7vw,6.8rem); font-weight:400; letter-spacing:.01em; line-height:.88; }.pp-heading h1 em { color:var(--pp-blue); font-style:normal; }.pp-heading>span { display:block; max-width:420px; margin-top:17px; color:var(--pp-muted); font-size:14px; line-height:1.65; }
  .pp-feature-card { position:relative; min-height:345px; overflow:hidden; border:1px solid #2d5f86; border-radius:14px; background:#102238; box-shadow:0 22px 54px rgba(0,0,0,.32); text-decoration:none; display:block; cursor:pointer; transition:border-color .25s; }.pp-feature-card:hover { border-color:var(--pp-blue); }.pp-feature-card::before,.pp-feature-card::after { position:absolute; z-index:4; top:46%; width:16px; height:34px; content:''; background:var(--pp-ink); }.pp-feature-card::before { left:-8px; border-radius:0 18px 18px 0; }.pp-feature-card::after { right:-8px; border-radius:18px 0 0 18px; }.pp-feature-card img,.pp-feature-card>.pp-image-fallback { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; transition:transform .4s; }.pp-feature-card:hover img { transform:scale(1.04); }.pp-image-fallback { background:linear-gradient(135deg,#063a65,#0a1524); }.pp-feature-wash { position:absolute; inset:0; background:linear-gradient(90deg,rgba(4,12,22,.9),rgba(4,12,22,.18) 74%),linear-gradient(0deg,rgba(4,12,22,.76),transparent 60%); }.pp-feature-rule { position:absolute; z-index:2; top:13px; right:20px; left:20px; height:4px; background:repeating-linear-gradient(90deg,var(--pp-blue) 0 7px,transparent 7px 13px); }.pp-feature-badge { position:absolute; z-index:3; top:27px; left:25px; display:inline-flex; align-items:center; gap:6px; border-radius:999px; padding:5px 9px; background:var(--pp-blue); color:#04151d; font-size:9px; font-weight:800; letter-spacing:.1em; text-transform:uppercase; }.pp-feature-badge i { width:5px; height:5px; border-radius:50%; background:#04151d; }.pp-feature-caption { position:absolute; z-index:3; right:24px; bottom:24px; left:24px; }.pp-feature-caption p { margin:0; color:var(--pp-blue-soft); font-size:10px; font-weight:700; letter-spacing:.14em; text-transform:uppercase; }.pp-feature-caption h2 { margin:7px 0 0; max-width:560px; font-family:'Bebas Neue',Impact,sans-serif; font-size:clamp(2rem,4vw,3.8rem); font-weight:400; letter-spacing:.01em; line-height:.95; }.pp-feature-caption>span { display:block; margin-top:13px; color:#e9f7ff; font-size:11px; font-weight:600; }.pp-feature-cta { display:inline-block; margin-top:14px; border:1px solid var(--pp-blue); border-radius:999px; padding:7px 16px; color:var(--pp-blue); font-family:'DM Sans',sans-serif; font-size:11px; font-weight:700; letter-spacing:.06em; transition:background .2s,color .2s; }.pp-feature-card:hover .pp-feature-cta { background:var(--pp-blue); color:#04151d; }
  .pp-events-shell { padding-top:0; padding-bottom:78px; }.pp-events-rail { position:relative; overflow:hidden; border:1px solid var(--pp-line); border-radius:18px; padding:clamp(19px,3vw,32px); background:linear-gradient(145deg,rgba(13,29,47,.97),rgba(8,20,34,.94)); box-shadow:0 18px 45px rgba(0,0,0,.2); }.pp-events-rail::before { position:absolute; top:0; right:35px; left:35px; height:2px; content:''; background:linear-gradient(90deg,transparent,var(--pp-blue) 28%,var(--pp-blue) 72%,transparent); box-shadow:0 0 16px rgba(41,220,255,.6); }.pp-rail-serial { position:absolute; top:16px; right:19px; color:#6086a5; font-size:8px; font-weight:700; letter-spacing:.16em; }.pp-rail-header { display:flex; align-items:end; justify-content:space-between; gap:20px; }.pp-rail-header h2 { margin:7px 0 0; font-family:'Bebas Neue',Impact,sans-serif; font-size:clamp(2rem,3.7vw,3.1rem); font-weight:400; letter-spacing:.02em; }.pp-rail-header>span { max-width:245px; color:var(--pp-muted); font-size:12px; line-height:1.55; }.pp-review-mode { margin-top:17px; border-left:2px solid var(--pp-blue); padding:8px 11px; background:rgba(41,220,255,.07); color:#d6f6ff; font-size:11px; line-height:1.5; }
  .pp-card-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:13px; margin-top:20px; }.pp-event-card { position:relative; display:block; min-height:280px; overflow:hidden; border:1px solid #2b597d; border-radius:12px; background:var(--pp-panel-2); color:var(--pp-white); text-decoration:none; transition:transform .22s cubic-bezier(.23,1,.32,1),border-color .22s ease,box-shadow .22s ease; }.pp-event-card:not(.is-sold):hover { border-color:var(--pp-blue); box-shadow:0 15px 28px rgba(14,123,188,.22); transform:translateY(-4px); }.pp-event-card>img,.pp-event-card>.pp-image-fallback { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; transition:transform .38s cubic-bezier(.23,1,.32,1); }.pp-event-card:not(.is-sold):hover>img { transform:scale(1.06); }.pp-card-overlay { position:absolute; inset:0; background:linear-gradient(0deg,rgba(3,10,18,.95),rgba(3,10,18,.07) 67%); }.pp-event-card::before,.pp-event-card::after { position:absolute; z-index:3; top:43%; width:10px; height:22px; content:''; background:var(--pp-panel); }.pp-event-card::before { left:-5px; border-radius:0 12px 12px 0; }.pp-event-card::after { right:-5px; border-radius:12px 0 0 12px; }.pp-card-live { position:absolute; z-index:4; top:10px; left:10px; display:inline-flex; align-items:center; gap:5px; border-radius:999px; padding:4px 7px; background:var(--pp-blue); color:#04151d; font-size:8px; font-weight:800; letter-spacing:.1em; text-transform:uppercase; }.pp-card-live i { width:5px; height:5px; border-radius:50%; background:currentColor; }.pp-card-code { position:absolute; z-index:4; top:12px; right:11px; color:rgba(232,250,255,.76); font-size:8px; font-weight:700; letter-spacing:.15em; }.pp-card-caption { position:absolute; z-index:4; right:14px; bottom:13px; left:14px; }.pp-card-caption>p { margin:0; color:var(--pp-blue-soft); font-size:9px; font-weight:700; letter-spacing:.12em; text-transform:uppercase; }.pp-card-caption h3 { margin:5px 0 0; font-family:'DM Sans',sans-serif; font-size:15px; font-weight:700; letter-spacing:-.04em; line-height:1.13; }.pp-card-caption>div { display:flex; flex-wrap:wrap; gap:4px 9px; margin-top:9px; color:#d9eef8; font-size:10px; font-weight:500; }.pp-card-caption strong { display:block; margin-top:10px; border-top:1px solid rgba(215,245,255,.17); padding-top:8px; color:var(--pp-blue-soft); font-size:10px; font-weight:700; }.pp-state { display:grid; min-height:240px; place-content:center; justify-items:center; gap:12px; color:var(--pp-muted); font-size:13px; text-align:center; }.pp-spinner { width:34px; height:34px; border:3px solid rgba(41,220,255,.2); border-top-color:var(--pp-blue); border-radius:50%; animation:ppspin .8s linear infinite; }.pp-error { color:var(--pp-blue-soft); } @keyframes ppspin { to{transform:rotate(360deg)} }
  @media (max-width:900px) { .pp-hero-layout { grid-template-columns:1fr; gap:28px; }.pp-feature-card { min-height:360px; }.pp-card-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
  .pp-tab-filter { display:flex; gap:8px; margin:20px 0 4px; }.pp-tab-filter button { display:inline-flex; align-items:center; gap:7px; border:1px solid var(--pp-line); border-radius:999px; padding:8px 16px; background:transparent; color:var(--pp-muted); font:700 12px 'DM Sans',sans-serif; letter-spacing:.05em; cursor:pointer; transition:border-color .18s,background .18s,color .18s; }.pp-tab-filter button i { width:6px; height:6px; border-radius:50%; background:var(--pp-blue); box-shadow:0 0 0 3px rgba(41,220,255,.18); }.pp-tab-filter button span { border-radius:999px; padding:2px 7px; background:rgba(41,220,255,.1); color:var(--pp-blue-soft); font-size:10px; }.pp-tab-filter button.is-active { border-color:var(--pp-blue); background:rgba(41,220,255,.1); color:var(--pp-white); }.pp-tab-filter button.is-active span { background:var(--pp-blue); color:#04151d; }
  .pp-card-ended { background:rgba(80,100,120,.55)!important; color:#b0c4d4!important; }.pp-card-ended i { display:none; }.pp-event-card.is-past { opacity:.72; }.pp-event-card.is-past .pp-card-overlay { background:linear-gradient(0deg,rgba(3,10,18,.98),rgba(3,10,18,.25) 67%)!important; }.pp-event-card.is-past img { filter:grayscale(30%) brightness(.85); }
  @media (max-width:600px) { .pp-scope::before { background-size:42px 42px; }.pp-events-hero { padding:18px 0 20px; }.pp-hero-layout { gap:0; }.pp-heading { display:none; }.pp-feature-card { order:-1; min-height:186px; aspect-ratio:1.82/1; border:5px solid #040a12; border-radius:19px; }.pp-feature-rule { top:10px; right:15px; left:15px; }.pp-feature-caption { right:15px; bottom:13px; left:15px; }.pp-feature-caption p { font-size:8px; }.pp-feature-caption h2 { max-width:280px; font-size:1.8rem; }.pp-feature-caption>span { margin-top:7px; font-size:8px; }.pp-feature-badge { top:15px; left:15px; font-size:8px; }.pp-feature-cta { display:none; }.pp-events-shell { padding-bottom:46px; }.pp-events-rail { border:5px solid #040a12; border-radius:19px; padding:15px; background:rgba(8,21,35,.94); }.pp-events-rail::before { display:none; }.pp-rail-header { display:block; border-radius:999px; padding:6px 12px; background:#040a12; text-align:center; }.pp-rail-header p { display:none; }.pp-rail-header h2 { margin:0; color:var(--pp-blue); font-size:1rem; }.pp-rail-header>span { display:none; }.pp-rail-serial { display:none; }.pp-tab-filter { gap:6px; margin:14px 0 2px; }.pp-tab-filter button { padding:6px 12px; font-size:11px; }.pp-card-grid { grid-template-columns:1fr; gap:10px; margin-top:9px; }.pp-event-card { min-height:0; aspect-ratio:1.82/1; border:5px solid #040a12; border-radius:19px; }.pp-card-caption { right:14px; bottom:12px; left:14px; }.pp-card-caption h3 { max-width:265px; font-size:13px; }.pp-card-caption>div { display:flex; margin-top:5px; font-size:9px; }.pp-card-caption>div span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }.pp-card-caption strong { font-size:9px; padding-top:5px; }.pp-card-code { top:13px; right:14px; font-size:7px; }.pp-card-live { top:13px; left:14px; border-radius:4px; padding:4px 7px; background:var(--pp-blue); color:#04151d; font-size:8px; }.pp-review-mode { margin-top:10px; border-left:0; border-radius:8px; padding:8px; font-size:9px; } }
  /* ── Pulse badge ── */
  .pp-card-live:not(.pp-card-ended) i { animation:pp-pulse 1.8s ease infinite; }
  @keyframes pp-pulse { 0%,100%{box-shadow:0 0 0 0 rgba(41,220,255,.7)} 50%{box-shadow:0 0 0 5px rgba(41,220,255,0)} }
  /* ── Countdown ── */
  .pp-countdown { color:var(--pp-blue)!important; font-size:9px!important; font-weight:700!important; letter-spacing:.05em!important; }
  /* ── Search bar ── */
  .pp-search-wrap { position:relative; display:flex; align-items:center; margin:10px 0 16px; }.pp-search-icon { position:absolute; left:12px; color:var(--pp-blue); font-size:18px; pointer-events:none; }.pp-search-input { width:100%; border:1px solid var(--pp-line); border-radius:999px; padding:9px 36px 9px 36px; background:rgba(10,25,40,.7); color:var(--pp-white); font:14px 'DM Sans',sans-serif; outline:none; transition:border-color .2s; }.pp-search-input::placeholder { color:var(--pp-muted); }.pp-search-input:focus { border-color:var(--pp-blue); }.pp-search-clear { position:absolute; right:12px; background:none; border:none; color:var(--pp-muted); font-size:13px; cursor:pointer; }
  /* ── Skeleton loading ── */
  .pp-skeleton-card { position:relative; min-height:280px; overflow:hidden; border:1px solid rgba(41,65,90,.5); border-radius:12px; background:rgba(12,23,37,.9); }.pp-sk-img { height:65%; background:linear-gradient(90deg,rgba(30,60,90,.4) 25%,rgba(41,220,255,.08) 50%,rgba(30,60,90,.4) 75%); background-size:200%; animation:pp-shimmer 1.4s infinite; }.pp-sk-body { padding:12px 14px; }.pp-sk-line { height:10px; border-radius:4px; background:linear-gradient(90deg,rgba(30,60,90,.5) 25%,rgba(41,220,255,.08) 50%,rgba(30,60,90,.5) 75%); background-size:200%; animation:pp-shimmer 1.4s infinite; margin-bottom:8px; }.pp-sk-short { width:35%; }.pp-sk-long { width:80%; }.pp-sk-med { width:55%; }
  @keyframes pp-shimmer { from{background-position:200% 0} to{background-position:-200% 0} }
  @media (max-width:600px) { .pp-search-wrap { margin:8px 0 10px; }.pp-skeleton-card { aspect-ratio:1.82/1; min-height:0; border:5px solid #040a12; border-radius:19px; } }
`

