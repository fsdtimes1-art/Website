import EventLinks from '../components/EventLinks'
import {activeOffer,earlySubtotal,ticketPrice,peoplePerPackage,feePerPerson} from '../lib/pricing'
/**
 * WhatsApp ticket-flow page — enhanced with SEO, confetti, share, countdown, order ref.
 */
import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Helmet } from 'react-helmet-async'
import confetti from 'canvas-confetti'
import { trackEvent, trackFunnelStep } from '../lib/analytics'
import {
  cancelDirectTransfer,
  claimFreeOrder,
  createWhatsappOrder,
  getEvent,
  getEventSlug,
  getOrderTotals,
  getPrivateOrder,
  joinEventWaitlist,
  lookupPrivateOrder,
  reserveDirectTransfer,
  submitDirectTransferProof,
  validatePromoCode,
} from '../lib/api'

const WHATSAPP_NUMBER = import.meta.env.VITE_WHATSAPP_NUMBER || '923001234567'

function TicketPicker({ categories = [], maxPerOrder = 10, selection, onSelectionChange }) {
  const selected = selection.category
  const quantity = selection.quantity
  const available = selected ? Number(selected.total_seats) - Number(selected.sold_seats) : 0
  const size=peoplePerPackage(selected)
  const maxQty=Math.floor(Math.min(available,Number(maxPerOrder||10),50)/size)*size

  return <div className="flow-ticket-list">
    {categories.map(category => {
      const remaining = Number(category.total_seats) - Number(category.sold_seats)
      const group=peoplePerPackage(category)
      const soldOut = remaining < group || group>Number(maxPerOrder||10)
      const active = selected?.id === category.id
      return <button key={category.id} className={`flow-ticket-row ${active ? 'is-selected' : ''} ${soldOut ? 'is-sold' : ''}`} disabled={soldOut} onClick={() => onSelectionChange({ category, quantity: active ? quantity : group })}>
        <span className="flow-ticket-radio" aria-hidden="true"><i /></span><span className="flow-ticket-copy"><strong>{category.name}</strong>{group>1 && <small>{group} individual QR tickets per package</small>}{soldOut && <small>Sold out</small>}</span><span className="flow-ticket-price">PKR {ticketPrice(category).toLocaleString()}<small>{activeOffer(category)?<><s>PKR {Number(category.price).toLocaleString()}</s> · {activeOffer(category).label||'Early bird'}</>:group>1?'per package':'per ticket'}</small></span>
      </button>
    })}
    {selected && <div className="flow-quantity">
      <div><p>{size>1?'Packages':'Quantity'}</p>
        <span>{size>1?quantity+' people · '+quantity+' QR tickets · Max '+maxQty/size+' packages':'Maximum '+maxQty+' tickets'}</span>
      </div>
      <div className="flow-stepper">
        <button aria-label="Decrease quantity" disabled={quantity<=size} onClick={()=>onSelectionChange({category:selected,quantity:quantity-size})}>−</button>
        <b>{quantity/size}</b>
        <button aria-label="Increase quantity" disabled={quantity>=maxQty} onClick={()=>onSelectionChange({category:selected,quantity:quantity+size})}>+</button>
      </div>
    </div>}
  </div>
}

function Field({ label, hint, ...props }) {
  return <label className="flow-field"><span>{label}</span><input {...props} />{hint && <small>{hint}</small>}</label>
}

function getCountdown(dateStr) {
  if (!dateStr) return null
  const diff = new Date(dateStr) - new Date()
  if (diff <= 0) return null
  const days  = Math.floor(diff / 86400000)
  const hours = Math.floor((diff % 86400000) / 3600000)
  const mins  = Math.floor((diff % 3600000) / 60000)
  if (days >= 7)  return `in ${days} days`
  if (days >= 1)  return `in ${days}d ${hours}h`
  if (hours >= 1) return `in ${hours}h ${mins}m`
  return `in ${mins} minutes`
}

export default function EventDetailWhatsApp() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const reviewEvent = location.state?.reviewEvent
  const [,refreshOffer]=useState(0)
  useEffect(()=>{const timer=setInterval(()=>refreshOffer(n=>n+1),5000);return ()=>clearInterval(timer)},[])
  const [event, setEvent] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [selection, setSelection] = useState({ category: null, quantity: 1 })
  const [form, setForm] = useState({ name: '', email: '', phone: '' })
  const [extraNames, setExtraNames] = useState([])
  const [formError, setFormError] = useState(null)
  const [sending, setSending] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [orderId, setOrderId] = useState(null)
  const [shareOk, setShareOk] = useState(false)

  // Direct transfer & private tracking state
  const [transferOrder, setTransferOrder] = useState(null) // { purchaseId, accessToken, transferRef, holdExpiresAt, totalAmount, instructions, status, reviewReason, transactionRef, tickets }
  const [txRefInput, setTxRefInput]       = useState('')
  const [proofFile, setProofFile]         = useState(null)
  const [uploadingProof, setUploadingProof] = useState(false)
  const [copiedField, setCopiedField]     = useState('')
  const [showLookup, setShowLookup]       = useState(false)
  const [lookupMessage,setLookupMessage] = useState(null)
  const [lookupRef, setLookupRef]         = useState('')
  const [lookupEmail, setLookupEmail]     = useState('')
  const [lookupLoading, setLookupLoading] = useState(false)
  const [holdSecsLeft, setHoldSecsLeft]   = useState(null)

  // Promo code state
  const [promoInput, setPromoInput]       = useState('')
  const [appliedPromo, setAppliedPromo]   = useState(null) // { code, discountType, discountValue, promoDiscount }
  const [promoError, setPromoError]       = useState(null)
  const [checkingPromo, setCheckingPromo] = useState(false)

  // Sold-out waitlist state
  const [waitlistCatId, setWaitlistCatId] = useState('')
  const [waitlistForm, setWaitlistForm]   = useState({ name: '', email: '', phone: '' })
  const [waitlistBusy, setWaitlistBusy]   = useState(false)
  const [waitlistMsg, setWaitlistMsg]     = useState('')

  useEffect(() => {
    if (reviewEvent) { setEvent(reviewEvent); setLoading(false); return }
    getEvent(id).then((ev) => {
      setEvent(ev)
      trackFunnelStep(ev.id, 'views')
      trackEvent('view_item', {
        currency: 'PKR',
        items: [{ item_id: ev.id, item_name: ev.name }],
      })
      const cleanSlug = getEventSlug(ev)
      const urlPromo = new URLSearchParams(window.location.search).get('promo')
      if (urlPromo) {
        const code = urlPromo.trim().toUpperCase()
        setPromoInput(code)
        validatePromoCode({ eventId: ev.id, categoryId: ev.seat_categories?.[0]?.id, quantity: peoplePerPackage(ev.seat_categories?.[0]), code })
          .then(res => { if (res?.valid) setAppliedPromo(res) })
          .catch(() => {})
      }
      if (cleanSlug && !searchParams.get('order') && !searchParams.get('token')) {
        const cleanPath = `/events/${cleanSlug}`
        if (window.location.pathname !== cleanPath) {
          window.history.replaceState({}, '', cleanPath)
        }
      }
    }).catch(err => setError(err.message)).finally(() => setLoading(false))
  }, [id, reviewEvent])

  // Fragments stay out of web server logs. Accept old emailed query links too.
  useEffect(() => {
    const params=location.hash.startsWith('#order=') ? new URLSearchParams(location.hash.slice(1)) : searchParams
    const purchaseId=params.get('order')
    const token=params.get('token')
    if (!purchaseId || !token) return
    window.history.replaceState(window.history.state,'',window.location.pathname)
    let active=true
    getPrivateOrder({purchaseId,token})
      .then(data=>{if(active) setTransferOrder({...data,accessToken:token})})
      .catch(err=>{if(active) setFormError(err.message)})
    return ()=>{active=false}
  },[location.hash,searchParams])

  useEffect(()=>{
    const waitingForTickets=transferOrder?.status==='completed' && (!transferOrder.tickets?.length || !transferOrder.emailStatus || transferOrder.emailStatus==='pending')
    if (transferOrder?.status!=='under_review' && !waitingForTickets) return
    const {purchaseId,accessToken}=transferOrder
    let active=true
    let pending=false
    async function refresh(){
      if (document.hidden || pending) return
      pending=true
      try {
        const next=await getPrivateOrder({purchaseId,token:accessToken})
        if(active && next.status!=='under_review') setTransferOrder({...next,accessToken})
      } catch { /* Keep the last confirmed status while offline. */ }
      finally { pending=false }
    }
    if (waitingForTickets && transferOrder.emailStatus===undefined) refresh()
    const timer=setInterval(refresh,30000)
    return ()=>{active=false;clearInterval(timer)}
  },[transferOrder])

  // Hold countdown timer
  useEffect(() => {
    if (!transferOrder?.holdExpiresAt || !['awaiting_transfer','correction_requested'].includes(transferOrder.status)) {
      setHoldSecsLeft(null)
      return
    }
    function tick() {
      const diff = Math.max(0, Math.floor((new Date(transferOrder.holdExpiresAt).getTime() - Date.now()) / 1000))
      setHoldSecsLeft(diff)
    }
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [transferOrder?.holdExpiresAt, transferOrder?.status])

  // Fire confetti when order submitted
  useEffect(() => {
    if (!submitted) return
    confetti({ particleCount: 130, spread: 80, origin: { y: 0.55 } })
  }, [submitted])

  function handleSelectionChange(next) {
    setSelection(next)
    if (appliedPromo && (next?.category?.id !== selection?.category?.id || next?.quantity !== selection?.quantity)) {
      setAppliedPromo(null)
      setPromoError(null)
    }
    if (next?.category && event) {
      trackFunnelStep(event.id, 'selects')
      trackEvent('select_item', {
        item_list_name: event.name,
        items: [{
          item_id: next.category.id,
          item_name: next.category.name,
          price: Number(next.category.price || 0)/peoplePerPackage(next.category),
          quantity: Number(next.quantity || 1),
        }],
      })
    }
    setExtraNames(previous => {
      const names = previous.slice(0, Math.max(next.quantity - 1, 0))
      while (names.length < next.quantity - 1) names.push('')
      return names
    })
  }

  async function handleShare() {
    const url = window.location.href
    if (navigator.share) {
      try {
        await navigator.share({ title: event?.name, text: `Book tickets for ${event?.name} on Faisalabad Times!`, url })
      } catch (_) {}
    } else {
      navigator.clipboard.writeText(url).catch(() => {})
      setShareOk(true)
      setTimeout(() => setShareOk(false), 2500)
    }
  }

  async function checkoutError(err){
    setFormError(err.message)
    if(!/price changed|early bird availability changed/i.test(err.message))return
    try{
      const updated=await getEvent(id)
      setEvent(updated)
      const category=updated.seat_categories.find(c=>c.id===selection.category?.id)
      if(!category || peoplePerPackage(category)!==peoplePerPackage(selection.category)) handleSelectionChange({category:null,quantity:1})
      else setSelection(prev=>({...prev,category}))
      setFormError('Ticket pricing changed. Please check the updated total before continuing.')
    }catch{ /* Keep the original refresh message. */ }
  }

  async function handleSendWhatsapp() {
    if (!selection.category) return setFormError('Please select a ticket type.')
    if (!form.name.trim()) return setFormError('Please enter your full name.')
    if (!form.email.trim() || !/\S+@\S+\.\S+/.test(form.email)) return setFormError('Please enter a valid email address.')
    if (extraNames.some(name => !name.trim())) return setFormError('Please enter a name for every additional ticket.')
    setFormError(null)
    setSending(true)
    const ticketNames = [form.name.trim(), ...extraNames.map(name => name.trim())]
    try {
      const { purchaseId, totalAmount, promoDiscount } = await createWhatsappOrder({
        eventId: event.id,
        categoryId: selection.category.id,
        quantity: selection.quantity, expectedFee:totalsForSelection.fees, expectedSubtotal:earlySubtotal(selection.category,selection.quantity).subtotal,
        buyerName: form.name.trim(),
        buyerEmail: form.email.trim(),
        buyerPhone: form.phone.trim(),
        ticketNames,
        promoCode: appliedPromo?.code || '',
      })
      setOrderId(purchaseId)
      trackFunnelStep(event.id, 'checkouts')
      trackEvent('begin_checkout', {
        currency: 'PKR',
        value: Number(totalAmount || 0),
        checkout_method: 'whatsapp',
        items: [{
          item_id: selection.category.id,
          item_name: `${event.name} — ${selection.category.name}`,
          price: Number(selection.category.price || 0)/peoplePerPackage(selection.category),
          quantity: Number(selection.quantity || 1),
        }],
      })
      const totals = getOrderTotals(selection.category.price, selection.quantity, event.discounts || [], feePerPerson(selection.category),earlySubtotal(selection.category,selection.quantity).subtotal, event)
      const discountLines = (event.discounts || []).map(discount => {
        const amount = discount.type === 'percent' ? totals.subtotal * Number(discount.value) / 100 : Number(discount.value)
        return `*${discount.label}${discount.type === 'percent' ? ` (-${discount.value}%)` : ''}:* − PKR ${amount.toLocaleString()}`
      })
      const eventDateStr = !Number.isNaN(new Date(event.date).getTime())
        ? new Date(event.date).toLocaleDateString('en-PK', { timeZone:'Asia/Karachi', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
        : 'TBA'
      const lines = [
        `🎟️ *New Ticket Order — ${event.name}*`, '',
        `*Date:* ${eventDateStr}`,
        `*Venue:* ${event.venue || 'TBA'}`, '',
        `*Name:* ${form.name.trim()}`,
        `*Email:* ${form.email.trim()}`,
        form.phone.trim() ? `*Phone:* ${form.phone.trim()}` : null,
        `*Category:* ${selection.category.name}`,
        `*Quantity:* ${selection.quantity}`,
        `*Attendees:* ${ticketNames.join(', ')}`, '',
        `*Ticket Price:* PKR ${totals.subtotal.toLocaleString()}`,
        ...discountLines,
        promoDiscount ? '*Promo:* - PKR '+Number(promoDiscount).toLocaleString() : null,
        `*Service fee:* PKR ${totals.fees.toLocaleString()}`,
        `*Total:* PKR ${Number(totalAmount).toLocaleString()}`, '',
        'I will send my payment screenshot and transaction reference in this chat.',
        `*Order Ref:* ${purchaseId}`,
      ].filter(Boolean).join('\n')
      const url = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(lines)}`
      setSubmitted(true)
      window.location.href = url
    } catch (err) {
      await checkoutError(err)
    } finally { setSending(false) }
  }

  async function handleStartDirectTransfer() {
    if (!selection.category) return setFormError('Please select a ticket type.')
    if (!form.name.trim()) return setFormError('Please enter your full name.')
    if (!form.email.trim() || !/\S+@\S+\.\S+/.test(form.email)) return setFormError('Please enter a valid email address.')
    if (extraNames.some(name => !name.trim())) return setFormError('Please enter a name for every additional ticket.')
    setFormError(null)
    setSending(true)
    const ticketNames = [form.name.trim(), ...extraNames.map(name => name.trim())]
    try {
      const res = await reserveDirectTransfer({
        eventId: event.id,
        categoryId: selection.category.id,
        quantity: selection.quantity, expectedFee:totalsForSelection.fees, expectedSubtotal:earlySubtotal(selection.category,selection.quantity).subtotal,
        buyerName: form.name.trim(),
        buyerEmail: form.email.trim(),
        buyerPhone: form.phone.trim(),
        ticketNames,
        promoCode: appliedPromo?.code || '',
      })
      setTransferOrder(res)
      trackFunnelStep(event.id, 'checkouts')
      trackEvent('begin_checkout', {
        currency: 'PKR',
        value: Number(res.totalAmount || 0),
        checkout_method: 'direct_transfer',
        items: [{
          item_id: selection.category.id,
          item_name: `${event.name} — ${selection.category.name}`,
          price: Number(selection.category.price || 0)/peoplePerPackage(selection.category),
          quantity: Number(selection.quantity || 1),
        }],
      })

    } catch (err) {
      await checkoutError(err)
    } finally {
      setSending(false)
    }
  }

  async function handleClaimFree() {
    if (!selection.category) return setFormError('Please select a ticket type.')
    if (!form.name.trim()) return setFormError('Please enter your full name.')
    if (!form.email.trim() || !/\S+@\S+\.\S+/.test(form.email)) return setFormError('Please enter a valid email address.')
    if (extraNames.some(name => !name.trim())) return setFormError('Please enter a name for every additional ticket.')
    setFormError(null)
    setSending(true)
    const ticketNames = [form.name.trim(), ...extraNames.map(name => name.trim())]
    try {
      const res = await claimFreeOrder({
        eventId: event.id,
        categoryId: selection.category.id,
        quantity: selection.quantity, expectedFee:totalsForSelection.fees, expectedSubtotal:earlySubtotal(selection.category,selection.quantity).subtotal,
        buyerName: form.name.trim(),
        buyerEmail: form.email.trim(),
        buyerPhone: form.phone.trim(),
        ticketNames,
        promoCode: appliedPromo?.code || '',
      })
      setTransferOrder({
        ...res,
        buyerEmail: form.email.trim(),
      })
      trackEvent('purchase', {
        transaction_id: res.purchaseId,
        currency: 'PKR',
        value: 0,
        checkout_method: 'free_claim',
        items: [{
          item_id: selection.category.id,
          item_name: `${event.name} — ${selection.category.name}`,
          price: 0,
          quantity: Number(selection.quantity || 1),
        }],
      })

    } catch (err) {
      await checkoutError(err)
    } finally {
      setSending(false)
    }
  }

  async function handleUploadProof(e) {
    e.preventDefault()
    if (!transferOrder) return
    if (!txRefInput.trim()) return setFormError('Please enter your transaction reference ID.')
    if (!proofFile) return setFormError('Please select a JPG or PNG payment screenshot.')
    setFormError(null)
    setUploadingProof(true)
    try {
      const res = await submitDirectTransferProof({
        purchaseId: transferOrder.purchaseId,
        accessToken: transferOrder.accessToken,
        transactionRef: txRefInput.trim(),
        file: await prepareProof(proofFile),
      })
      setTransferOrder(prev => ({
        ...prev,
        status: res.status,
        transactionRef: res.transactionRef,
        submittedAt: res.submittedAt,
        lateSubmission: res.lateSubmission,
        reviewReason: null,
      }))
      setProofFile(null)
      if (event?.id) trackFunnelStep(event.id, 'proofs')
      trackEvent('add_payment_info', {
        currency: 'PKR',
        value: Number(transferOrder.totalAmount || 0),
        payment_type: 'direct_transfer_proof',
        item_name: event?.name || 'Event',
      })
    } catch (err) {
      setFormError(err.message)
    } finally {
      setUploadingProof(false)
    }
  }

  async function handleLookupOrder(e) {
    e.preventDefault()
    if (!lookupRef.trim() || !lookupEmail.trim()) return setFormError('Enter both Order Reference and Email.')
    setFormError(null)
    setLookupLoading(true)
    try {
      const found = await lookupPrivateOrder({ orderRef: lookupRef.trim(), email: lookupEmail.trim() })
      setLookupMessage(found.message)
    } catch (err) {
      setFormError(err.message)
    } finally {
      setLookupLoading(false)
    }
  }

  function copyValue(key, val) {
    navigator.clipboard?.writeText(String(val)).catch(() => {})
    setCopiedField(key)
    setTimeout(() => setCopiedField(''), 2000)
  }

  async function handleApplyPromo() {
    if (!promoInput.trim()) return
    setPromoError(null)
    setCheckingPromo(true)
    try {
      const res = await validatePromoCode({
        eventId: event.id,
        categoryId: selection.category?.id,
        quantity: selection.quantity,
        code: promoInput.trim(),
      })
      setAppliedPromo(res)
    } catch (err) {
      setAppliedPromo(null)
      setPromoError(err.message)
    } finally {
      setCheckingPromo(false)
    }
  }

  async function handleJoinWaitlist(e) {
    e.preventDefault()
    if (!waitlistCatId || !waitlistForm.name.trim() || !waitlistForm.email.trim()) return
    setWaitlistBusy(true)
    setWaitlistMsg('')
    try {
      const res = await joinEventWaitlist({
        eventId: event.id,
        categoryId: waitlistCatId,
        name: waitlistForm.name.trim(),
        email: waitlistForm.email.trim(),
        phone: waitlistForm.phone.trim(),
      })
      setWaitlistMsg(res.message || 'You are on the waitlist!')
      setWaitlistForm({ name: '', email: '', phone: '' })
    } catch (err) {
      setWaitlistMsg(err.message)
    } finally {
      setWaitlistBusy(false)
    }
  }

  if (loading) return <div className="flow-loading"><span />Loading event…</div>
  if (error || !event) return <div className="flow-loading"><p>{error || 'Event not found'}</p><button onClick={() => navigate('/events')}>Back to events</button></div>

  const eventDate = new Date(event.date)
  const date = Number.isNaN(eventDate.getTime()) ? 'Date to be announced' : eventDate.toLocaleDateString('en-PK', { timeZone:'Asia/Karachi', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const startTime = Number.isNaN(eventDate.getTime()) ? '' : eventDate.toLocaleTimeString('en-PK', { timeZone:'Asia/Karachi', hour: '2-digit', minute: '2-digit' })
  const endTime = event.end_time ? new Date(event.end_time).toLocaleTimeString('en-PK', { timeZone:'Asia/Karachi', hour: '2-digit', minute: '2-digit' }) : ''
  const time = startTime && endTime ? `${startTime} – ${endTime}` : startTime
  const totals = selection.category ? getOrderTotals(selection.category.price, selection.quantity, event.discounts || [], feePerPerson(selection.category),earlySubtotal(selection.category,selection.quantity).subtotal, event) : null
  const totalsForSelection=totals
  const promoDiscount = appliedPromo && totals
    ? (appliedPromo.discountType === 'percent'
        ? Math.min(Math.round(Math.max(totals.subtotal - totals.discountAmount, 0) * appliedPromo.discountValue / 100), Math.max(totals.subtotal - totals.discountAmount, 0))
        : Math.min(appliedPromo.discountValue, Math.max(totals.subtotal - totals.discountAmount, 0)))
    : 0
  const early=selection.category&&earlySubtotal(selection.category,selection.quantity)
  const orderTotal = totals ? Math.max(totals.total - promoDiscount, 0) : 0
  const salesClosed = Boolean(event.sales_close_at && new Date(event.sales_close_at).getTime() <= Date.now())
  const soldOutCategories = (event.seat_categories || []).filter(c => Number(c.total_seats) - Number(c.sold_seats) < peoplePerPackage(c))
  const countdown = getCountdown(event.date)

  return <main className="flow-page"><style>{ticketFlowCss}</style>
    <Helmet>
      <title>{event.name} — Buy Tickets | Faisalabad Times</title>
      <meta name="description" content={`Book tickets for ${event.name} at ${event.venue || 'Faisalabad'}. ${date}. Fast WhatsApp booking — no account needed.`} />
      <meta property="og:title" content={`${event.name} | Faisalabad Times`} />
      <meta property="og:description" content={`Get tickets for ${event.name} — ${date}${event.venue ? ` at ${event.venue}` : ''}.`} />
      {event.image_url && <meta property="og:image" content={event.image_url} />}
      <meta property="og:type" content="website" />
    </Helmet>
    <section className="flow-hero">{event.image_url ? <img src={event.image_url} alt={event.name} /> : <div /> }<div className="flow-hero-shade" />
      <button onClick={() => navigate('/events')}>← Back to events</button>
      <div className="flow-hero-actions">
        <button className="flow-share-btn" onClick={handleShare} title="Share this event">
          {shareOk ? '✓ Link copied!' : '↑ Share'}
        </button>
      </div>
      <span>LIVE EVENT</span>
    </section>
    <div className="container flow-wrap"><section className="flow-main"><div className="flow-event-title"><h1>{event.name}</h1><div><span>◷ {date}{time && ` · ${time}`}</span></div></div><nav className="flow-tabs"><a href="#tickets">Tickets</a><a href="#details">Event details</a></nav>
      <section className="flow-info"><div><p>Date</p><strong>{date}</strong></div><div><p>Time</p><strong>{time || 'Time TBA'}</strong></div>{event.venue && <div><p>Venue</p><strong>{event.venue}</strong></div>}{countdown && <div className="flow-countdown"><p>Starts</p><strong>⏱ {countdown}</strong></div>}</section>
      <section id="tickets" className="flow-section"><header><p>01 / SELECT</p><h2>Choose your tickets</h2></header><TicketPicker categories={event.seat_categories || []} maxPerOrder={event.max_tickets_per_order || 10} selection={selection} onSelectionChange={handleSelectionChange} />
        {soldOutCategories.length > 0 && (
          <div style={{ marginTop: '14px', border: '1px dashed #385d78', borderRadius: '12px', padding: '14px', background: '#07111e' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <strong style={{ fontSize: '13px', color: '#a9f4ff' }}>Sold-Out Waitlist / Notify Me</strong>
                <p style={{ margin: '2px 0 0', fontSize: '11px', color: '#8faec2' }}>Leave your details to get notified if seats open up.</p>
              </div>
              {!waitlistCatId && (
                <button type="button" onClick={() => setWaitlistCatId(soldOutCategories[0].id)} style={{ background: 'rgba(41,220,255,0.12)', border: '1px solid #29dcff', color: '#a9f4ff', borderRadius: '8px', padding: '7px 12px', fontSize: '11px', fontWeight: '700', cursor: 'pointer' }}>
                  Join Waitlist
                </button>
              )}
            </div>
            {waitlistCatId && (
              <form onSubmit={handleJoinWaitlist} style={{ display: 'grid', gap: '8px', marginTop: '12px' }}>
                <select value={waitlistCatId} onChange={e => setWaitlistCatId(e.target.value)} style={{ width: '100%', border: '1px solid #416783', borderRadius: '8px', padding: '9px', background: '#050b14', color: '#fff', fontSize: '12px' }}>
                  {soldOutCategories.map(c => <option key={c.id} value={c.id}>{c.name} (Sold Out)</option>)}
                </select>
                <input placeholder="Your full name *" value={waitlistForm.name} onChange={e => setWaitlistForm(f => ({ ...f, name: e.target.value }))} required style={{ width: '100%', border: '1px solid #416783', borderRadius: '8px', padding: '9px', background: '#050b14', color: '#fff', fontSize: '12px' }} />
                <input type="email" placeholder="Your email *" value={waitlistForm.email} onChange={e => setWaitlistForm(f => ({ ...f, email: e.target.value }))} required style={{ width: '100%', border: '1px solid #416783', borderRadius: '8px', padding: '9px', background: '#050b14', color: '#fff', fontSize: '12px' }} />
                <input placeholder="Phone / WhatsApp (optional)" value={waitlistForm.phone} onChange={e => setWaitlistForm(f => ({ ...f, phone: e.target.value }))} style={{ width: '100%', border: '1px solid #416783', borderRadius: '8px', padding: '9px', background: '#050b14', color: '#fff', fontSize: '12px' }} />
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="submit" disabled={waitlistBusy} style={{ flex: 1, border: 0, borderRadius: '8px', padding: '9px', background: '#29dcff', color: '#04151d', fontWeight: '800', fontSize: '12px', cursor: 'pointer' }}>
                    {waitlistBusy ? 'Saving…' : 'Notify Me'}
                  </button>
                  <button type="button" onClick={() => setWaitlistCatId('')} style={{ border: '1px solid #416783', borderRadius: '8px', padding: '9px 12px', background: 'transparent', color: '#8faec2', fontSize: '12px', cursor: 'pointer' }}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
            {waitlistMsg && <p style={{ margin: '8px 0 0', fontSize: '12px', color: '#86efac' }}>{waitlistMsg}</p>}
          </div>
        )}
      </section>
      {event.description && <section id="details" className="flow-section flow-about"><header><p>02 / ABOUT</p><h2>Event details</h2></header><p>{event.description}</p></section>}
      {event.venue && (
        <section className="flow-section">
          <header><p>03 / LOCATION</p><h2>Venue map</h2></header>
          <div style={{ borderRadius: '12px', overflow: 'hidden', border: '1px solid #255473', background: '#07111e' }}>
            <iframe
              title={`Map for ${event.venue}`}
              src={`https://www.google.com/maps?q=${encodeURIComponent(event.venue + ', Faisalabad, Pakistan')}&output=embed`}
              style={{ width: '100%', height: '230px', border: 0, display: 'block' }}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
            />
          </div>
        </section>
      )}
    </section>
    <aside className="flow-cart"><div className="flow-cart-top"><p>Your ticket desk</p><h2>{transferOrder ? 'Direct transfer' : submitted ? 'Order prepared' : selection.category ? 'Order summary' : 'Your order'}</h2></div>
      {transferOrder ? (
        <div className="flow-cart-body">
          <div className="flow-order-ref" style={{ margin: 0 }}>
            <p>Transfer Reference · {transferOrder.status?.replace(/_/g, ' ').toUpperCase()}</p>
            <strong>{transferOrder.transferRef || transferOrder.purchaseId?.slice(-10).toUpperCase()}</strong>
            {holdSecsLeft !== null && ['awaiting_transfer','correction_requested'].includes(transferOrder.status) && (
              <div style={{
                marginTop: '10px', padding: '12px 14px', borderRadius: '10px',
                background: holdSecsLeft > 300 ? 'rgba(41,220,255,0.14)' : 'rgba(239,68,68,0.18)',
                border: `1.5px solid ${holdSecsLeft > 300 ? '#29dcff' : '#f87171'}`,
                textAlign: 'center',
              }}>
                <p style={{ margin: 0, fontSize: '10px', fontWeight: '800', letterSpacing: '0.14em', textTransform: 'uppercase', color: holdSecsLeft > 300 ? '#a9f4ff' : '#fca5a5' }}>
                  {holdSecsLeft > 0 ? '⏱ Seats Reserved — Complete Transfer Within' : '⚠️ Reservation Hold Expired'}
                </p>
                <div style={{
                  marginTop: '4px', fontFamily: "'Bebas Neue', Impact, sans-serif",
                  fontSize: '2.1rem', letterSpacing: '0.08em', lineHeight: 1,
                  color: holdSecsLeft > 300 ? '#ffffff' : '#fecaca',
                  fontVariantNumeric: 'tabular-nums',
                }}>
                  {holdSecsLeft > 0
                    ? `${String(Math.floor(holdSecsLeft / 60)).padStart(2, '0')}:${String(holdSecsLeft % 60).padStart(2, '0')}`
                    : '00:00'}
                </div>
                <p style={{ margin: '4px 0 0', fontSize: '10px', color: '#b8d5e6' }}>
                  {holdSecsLeft > 0
                    ? 'Upload your screenshot before the timer hits 00:00 or seats will be released.'
                    : 'Submit your screenshot quickly if seats are still available.'}
                </p>
              </div>
            )}
          </div>

          {transferOrder.instructions && (
            <div style={{ background: '#07111e', border: '1px solid #255473', borderRadius: '10px', padding: '12px', display: 'grid', gap: '8px', fontSize: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ color: '#8faec2' }}>Bank / Wallet</span>
                <strong>{transferOrder.instructions.method}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <span style={{ color: '#8faec2' }}>Title</span>
                <button type="button" onClick={() => copyValue('title', transferOrder.instructions.accountTitle)} style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid #355872', color: '#fff', borderRadius: '6px', padding: '3px 8px', fontSize: '11px', cursor: 'pointer' }}>
                  {copiedField === 'title' ? '✓ Copied' : `${transferOrder.instructions.accountTitle} · Copy`}
                </button>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <span style={{ color: '#8faec2' }}>Account / IBAN</span>
                <button type="button" onClick={() => copyValue('acct', transferOrder.instructions.accountNumber)} style={{ background: 'rgba(41,220,255,0.12)', border: '1px solid #29dcff', color: '#a9f4ff', borderRadius: '6px', padding: '4px 8px', fontSize: '11px', fontWeight: '700', cursor: 'pointer' }}>
                  {copiedField === 'acct' ? '✓ Copied' : `${transferOrder.instructions.accountNumber} · Copy`}
                </button>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <span style={{ color: '#8faec2' }}>Amount</span>
                <button type="button" onClick={() => copyValue('amt', Number(transferOrder.totalAmount || 0))} style={{ background: 'rgba(41,220,255,0.12)', border: '1px solid #29dcff', color: '#29dcff', borderRadius: '6px', padding: '4px 8px', fontSize: '12px', fontWeight: '800', cursor: 'pointer' }}>
                  {copiedField === 'amt' ? '✓ Copied' : `PKR ${Number(transferOrder.totalAmount || 0).toLocaleString()} · Copy`}
                </button>
              </div>
              <p style={{ margin: '2px 0 0', color: '#9ab9cb', fontSize: '11px', lineHeight: 1.4 }}>
                {transferOrder.instructions.instructions || 'Transfer the exact amount via JazzCash, Easypaisa, SadaPay, or your bank app, then upload the receipt below.'}
              </p>
            </div>
          )}

          {/* Private return link */}
          <div style={{ background: '#10243a', borderRadius: '8px', padding: '9px 10px', fontSize: '11px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <span style={{ color: '#b8d5e6' }}>Save order link before switching apps:</span>
            <button type="button" onClick={() => copyValue('link', `${window.location.origin}/events/${getEventSlug(event) || id}?order=${transferOrder.purchaseId}&token=${transferOrder.accessToken}`)} style={{ background: '#050b14', border: '1px solid #416783', color: '#fff', borderRadius: '6px', padding: '5px 8px', fontSize: '10px', cursor: 'pointer', flexShrink: 0 }}>
              {copiedField === 'link' ? '✓ Copied' : 'Copy Link'}
            </button>
          </div>

          {transferOrder.status === 'under_review' && (
            <div style={{ background: 'rgba(41,220,255,0.1)', border: '1px solid rgba(41,220,255,0.4)', borderRadius: '10px', padding: '14px', textAlign: 'center' }}>
              <strong style={{ color: '#29dcff', fontSize: '14px' }}>⏳ Under review</strong>
              <p style={{ color: '#b8d5e6', fontSize: '12px', margin: '6px 0 10px', lineHeight: 1.5 }}>
                This page checks for updates every 30 seconds. We received your screenshot &amp; reference ({transferOrder.transactionRef}). Once verified, your booking PDF and entry instructions will be emailed to you.
              </p>
              <a
                href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(`Hi Faisalabad Times, I need help with my booking ${transferOrder.transferRef || transferOrder.purchaseId} for ${event?.name || 'event'}.`)}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{ display: 'inline-block', padding: '6px 12px', borderRadius: '6px', background: 'rgba(37,211,102,0.14)', border: '1px solid rgba(37,211,102,0.4)', color: '#86efac', fontSize: '11px', fontWeight: 600, textDecoration: 'none' }}
              >
                Need Help? Message Us on WhatsApp
              </a>
            </div>
          )}

          {transferOrder.status === 'correction_requested' && (
            <div style={{ background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.5)', borderRadius: '10px', padding: '12px', fontSize: '12px', color: '#fde68a', display: 'grid', gap: '8px' }}>
              <div><strong>↩ Correction Requested:</strong> {transferOrder.reviewReason || 'Please upload a clearer screenshot or valid transaction reference.'}</div>
              <a
                href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(`Hi Faisalabad Times, I received a correction request for booking ${transferOrder.transferRef || transferOrder.purchaseId} (${event?.name || 'event'}).`)}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{ justifySelf: 'start', display: 'inline-block', padding: '6px 10px', borderRadius: '6px', background: 'rgba(37,211,102,0.14)', border: '1px solid rgba(37,211,102,0.4)', color: '#86efac', fontSize: '11px', fontWeight: 600, textDecoration: 'none' }}
              >
                Need Help? Message Us on WhatsApp
              </a>
            </div>
          )}

          {transferOrder.status === 'rejected' && (
            <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.45)', borderRadius: '10px', padding: '12px', fontSize: '12px', color: '#fca5a5' }}>
              <strong>✕ Payment Rejected:</strong> {transferOrder.reviewReason || 'Verification failed.'}
            </div>
          )}

          {transferOrder.status === 'completed' && (
            <div style={{ background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.45)', borderRadius: '10px', padding: '14px', fontSize: '12px', color: '#86efac' }}>
              <EventLinks links={event.links}/>
              {transferOrder.tickets?.some(t=>t.dynamic_qr)&&<p>For entry, open <a style={{color:'inherit'}} href="/my-tickets">My Tickets</a> with your booking email and internet access.</p>}
              <strong>{transferOrder.tickets?.length ? 'Booking confirmed' : 'Approved. Preparing tickets.'}</strong>
              <p style={{ margin: '6px 0 0', color: '#d1fae5' }}>
                {transferOrder.emailStatus==='failed' ? 'Email delivery failed. Contact support with your reference. Do not pay again.'
                  : transferOrder.emailStatus==='sent' ? 'Tickets emailed to '+transferOrder.buyerEmail+'.'
                  : 'Keep your booking reference. If your tickets do not arrive, contact support before placing another order.'}
              </p>
            </div>
          )}

          {['awaiting_transfer', 'correction_requested', 'expired'].includes(transferOrder.status) && (
            <form onSubmit={handleUploadProof} style={{ display: 'grid', gap: '10px' }}>
              <Field
                label="Transaction ID (TID) *"
                value={txRefInput}
                onChange={e => setTxRefInput(e.target.value)}
                placeholder="e.g. TID-987654321"
              />
              <label className="flow-field">
                <span>Payment Screenshot (JPG / PNG) *</span>
                <input
                  type="file" required
                  accept="image/jpeg,image/png"
                  onChange={e => setProofFile(e.target.files?.[0] || null)}
                />
                <small>Show amount, date &amp; TID clearly.</small>
              </label>
              {formError && <p className="flow-error">{formError}</p>}
              <button type="submit" className="flow-whatsapp" disabled={uploadingProof || !proofFile || txRefInput.trim().length<3}>
                {uploadingProof ? 'Uploading…' : transferOrder.status === 'correction_requested' ? 'Resubmit Proof →' : 'Submit Payment Proof →'}
              </button>
            </form>
          )}

          {['awaiting_transfer', 'correction_requested'].includes(transferOrder.status) && (
            <button
              type="button"
              disabled={uploadingProof}
              onClick={async () => {
                try {
                  await cancelDirectTransfer({ purchaseId: transferOrder.purchaseId, accessToken: transferOrder.accessToken })
                  setTransferOrder(null)
                  setTxRefInput('')
                  setProofFile(null)
                  setFormError(null)
                  setSearchParams({}, { replace: true })
                } catch (err) {
                  setFormError(err.message)
                }
              }}
              style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.4)', borderRadius: '8px', padding: '9px', color: '#fca5a5', fontSize: '12px', cursor: 'pointer' }}
            >
              Cancel Reservation &amp; Change Tickets
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setTransferOrder(null)
              setTxRefInput('')
              setProofFile(null)
              setFormError(null)
              setSearchParams({}, { replace: true })
            }}
            style={{ background: 'transparent', border: '1px solid #3a6684', borderRadius: '8px', padding: '10px', color: '#b8d5e6', fontSize: '12px', cursor: 'pointer' }}
          >
            Start a new order
          </button>
        </div>
      ) : submitted ? <div className="flow-success"><i>✓</i><h3>WhatsApp is ready</h3>
        {orderId && <div className="flow-order-ref"><p>Order Reference</p><strong>{orderId.slice(-10).toUpperCase()}</strong></div>}
        <p>Send the prepared message. After payment is confirmed, your ticket will be delivered to the email address you entered.</p>
        <button onClick={() => { setSubmitted(false); setOrderId(null); setSelection({ category: null, quantity: 1 }); setForm({ name: '', email: '', phone: '' }); setExtraNames([]) }}>Start a new order</button>
      </div> : <div className="flow-cart-body">
        <div className="flow-step">1. Ticket choice <b>{selection.category ? `${selection.quantity/peoplePerPackage(selection.category)} × ${selection.category.name}` : 'Not selected'}</b></div>
        <Field label="Full name *" name="name" value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} placeholder="e.g. Ahmed Khan" />
        <Field label="Email *" name="email" type="email" value={form.email} onChange={event => setForm(current => ({ ...current, email: event.target.value }))} placeholder="E-tickets sent here" />
        <Field label="Phone" name="phone" type="tel" value={form.phone} onChange={event => setForm(current => ({ ...current, phone: event.target.value }))} placeholder="+92 300 000 0000" />
        {extraNames.length > 0 && <div className="flow-extra"><p>Additional attendee names *</p>{extraNames.map((name, index) => <input key={index} value={name} onChange={event => setExtraNames(current => current.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} placeholder={`Ticket ${index + 2} — full name`} />)}</div>}
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <input
            style={{ flex: 1, border: '1px solid #416783', borderRadius: '8px', padding: '10px', background: '#050b14', color: '#fff', fontSize: '12px', textTransform: 'uppercase' }}
            placeholder="Promo / Coupon code (optional)"
            value={promoInput}
            onChange={e => setPromoInput(e.target.value.toUpperCase())}
          />
          <button
            type="button"
            onClick={handleApplyPromo}
            disabled={checkingPromo || !promoInput.trim()}
            style={{ border: '1px solid var(--f-blue)', borderRadius: '8px', padding: '10px 12px', background: 'rgba(41,220,255,0.1)', color: '#a9f4ff', fontSize: '11px', fontWeight: '700', cursor: 'pointer' }}
          >
            {checkingPromo ? '…' : 'Apply'}
          </button>
        </div>
        {promoError && <p className="flow-error">{promoError}</p>}
        {appliedPromo && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.4)', borderRadius: '8px', padding: '7px 10px', fontSize: '11px', color: '#86efac' }}>
            <span>Promo <strong>{appliedPromo.code}</strong> applied (− PKR {promoDiscount.toLocaleString()})</span>
            <button type="button" onClick={() => { setAppliedPromo(null); setPromoInput('') }} style={{ background: 'none', border: 'none', color: '#fca5a5', cursor: 'pointer', fontSize: '11px' }}>Remove</button>
          </div>
        )}
        {early?.units>0&&<div style={{color:'#67e8f9',fontSize:13,lineHeight:1.6}}>Early bird · {early.units} of {selection.quantity} discounted · Save PKR {early.saving.toLocaleString()}
          {activeOffer(selection.category)?.until&&<div>Ends {new Date(selection.category.early_offer.until).toLocaleString('en-PK',{timeZone:'Asia/Karachi'})} PKT</div>}</div>}
        <div className="flow-total">{totals ? <><div><span>{selection.quantity/peoplePerPackage(selection.category)} × {selection.category.name}</span><b>PKR {totals.subtotal.toLocaleString()}</b></div>{totals.discountAmount > 0 && <div><span>Discount</span><b>− PKR {totals.discountAmount.toLocaleString()}</b></div>}{promoDiscount > 0 && <div><span>Promo ({appliedPromo.code})</span><b>− PKR {promoDiscount.toLocaleString()}</b></div>}{Number(selection.category.fee_discount)>0 && <small>Fee discount applied · PKR {selection.category.fee_discount} off per person</small>}<div><span>Service fee · {selection.quantity} × PKR {feePerPerson(selection.category)}</span><b>PKR {totals.fees.toLocaleString()}</b></div><div className="flow-grand"><span>Total due</span><strong>PKR {orderTotal.toLocaleString()}</strong></div></> : <p>Select a ticket type to see your total.</p>}</div>
        {formError && <p className="flow-error">{formError}</p>}
        {salesClosed ? (
          <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.45)', borderRadius: '8px', padding: '12px', color: '#fca5a5', fontSize: '12px', textAlign: 'center', fontWeight: '700' }}>
            Ticket sales for this event have closed.
          </div>
        ) : selection.category && orderTotal === 0 ? (
          <button className="flow-whatsapp" onClick={handleClaimFree} disabled={sending}>
            {sending ? 'Issuing free tickets…' : 'Claim Free Tickets (PKR 0) →'}
          </button>
        ) : (
          <>
            {event.whatsapp_enabled !== false && (
              <button className="flow-whatsapp" onClick={handleSendWhatsapp} disabled={sending}>{sending ? 'Preparing order…' : 'Continue on WhatsApp →'}</button>
            )}
            {event.direct_transfer_enabled && (
              <button
                type="button"
                onClick={handleStartDirectTransfer}
                disabled={sending}
                style={{ border: '1px solid var(--f-blue)', borderRadius: '8px', padding: '13px', background: 'rgba(41,220,255,0.1)', color: '#a9f4ff', font: '700 13px "DM Sans",sans-serif', cursor: sending ? 'not-allowed' : 'pointer' }}
              >
                {sending ? 'Reserving…' : `Pay via Direct Transfer (${event.direct_transfer_method}) →`}
              </button>
            )}
          </>
        )}
        {event.dynamic_qr && <p className="flow-note">Live QR entry · Bring phone with internet.</p>}
        <p className="flow-note">E-tickets are emailed once payment is verified.</p>

        <div style={{ borderTop: '1px dashed #255473', paddingTop: '10px', textAlign: 'center' }}>
          <button type="button" onClick={() => setShowLookup(s => !s)} style={{ background: 'none', border: 'none', color: '#8faec2', fontSize: '11px', textDecoration: 'underline', cursor: 'pointer' }}>
            {showLookup ? 'Hide order lookup' : 'Already reserved? Track / upload proof'}
          </button>
          {showLookup && (
            <form onSubmit={handleLookupOrder} style={{ display: 'grid', gap: '8px', marginTop: '10px', textAlign: 'left' }}>
              {lookupMessage && <p role="status">{lookupMessage}</p>}
              <input className="flow-lookup-input" style={{ width: '100%', border: '1px solid #416783', borderRadius: '8px', padding: '9px', background: '#050b14', color: '#fff', fontSize: '12px' }} placeholder="Order Ref (e.g. FT-A1B2C3)" value={lookupRef} onChange={e => setLookupRef(e.target.value)} />
              <input className="flow-lookup-input" type="email" style={{ width: '100%', border: '1px solid #416783', borderRadius: '8px', padding: '9px', background: '#050b14', color: '#fff', fontSize: '12px' }} placeholder="Email used for booking" value={lookupEmail} onChange={e => setLookupEmail(e.target.value)} />
              <button type="submit" disabled={lookupLoading} style={{ border: '1px solid #3a6684', borderRadius: '8px', padding: '9px', background: '#10243a', color: '#fff', fontSize: '12px', cursor: 'pointer' }}>
                {lookupLoading ? 'Checking…' : 'Email my private link'}
              </button>
            </form>
          )}
        </div>
      </div>}
    </aside></div>
  </main>
}

const ticketFlowCss = `
  .flow-page { --f-ink:#050b14; --f-panel:#0b1725; --f-panel2:#10243a; --f-blue:#29dcff; --f-line:#255473; min-height:100vh; padding-top:86px; background:var(--f-ink); color:#f2fbff; font-family:'DM Sans',sans-serif; }.flow-page *{box-sizing:border-box}.flow-loading{min-height:70vh;padding-top:120px;display:grid;place-content:center;gap:14px;background:var(--f-ink);color:#f2fbff;text-align:center}.flow-loading span{width:34px;height:34px;margin:auto;border:3px solid rgba(41,220,255,.2);border-top-color:var(--f-blue);border-radius:50%;animation:flowspin .8s linear infinite}.flow-loading button{border:1px solid var(--f-blue);padding:10px 15px;background:transparent;color:#fff;cursor:pointer}@keyframes flowspin{to{transform:rotate(360deg)}}
  .flow-hero{position:relative;height:clamp(220px,38vw,500px);overflow:hidden;background:#06111e}.flow-hero>img,.flow-hero>div{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center}.flow-hero-shade{background:linear-gradient(0deg,rgba(9,7,13,.95),rgba(9,7,13,.05) 70%)}.flow-hero>button{position:absolute;z-index:3;top:24px;left:24px;border:1px solid rgba(255,255,255,.22);border-radius:999px;padding:9px 14px;background:rgba(9,7,13,.78);color:#fff;font:600 12px 'DM Sans',sans-serif;cursor:pointer;backdrop-filter:blur(6px)}.flow-hero>span{position:absolute;z-index:2;left:30px;bottom:24px;border-radius:999px;padding:5px 9px;background:var(--f-blue);color:#250713;font-size:9px;font-weight:800;letter-spacing:.12em}
  .flow-wrap{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:42px;padding-top:38px;padding-bottom:80px}.flow-event-title h1{margin:0;font-family:'Bebas Neue',Impact,sans-serif;font-size:clamp(2.6rem,5vw,4.5rem);font-weight:400;letter-spacing:.02em;line-height:.95}.flow-event-title>div{display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:16px;color:#a9c9da;font-size:13px;font-weight:600}.flow-tabs{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:28px 0 20px;border-radius:999px;padding:6px;background:#080609}.flow-tabs a{border-radius:999px;padding:10px;color:#a9c9da;font-size:12px;font-weight:700;text-align:center;text-decoration:none}.flow-tabs a:first-child{background:var(--f-blue);color:#230711}.flow-info{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}.flow-info>div{min-height:84px;border:1px solid var(--f-line);border-radius:12px;padding:14px;background:var(--f-panel)}.flow-info p,.flow-section header p{margin:0;color:#a9f4ff;font-size:9px;font-weight:800;letter-spacing:.13em;text-transform:uppercase}.flow-info strong{display:block;margin-top:7px;color:#fff;font-size:13px;line-height:1.35}.flow-section{margin-top:42px}.flow-section header{display:flex;align-items:end;justify-content:space-between;gap:15px;margin-bottom:14px}.flow-section h2{margin:5px 0 0;font-family:'Bebas Neue',Impact,sans-serif;font-size:2rem;font-weight:400;letter-spacing:.02em}.flow-about>p{max-width:700px;color:#a8c4d6;font-size:14px;line-height:1.75}
  .flow-ticket-list{display:grid;gap:9px}.flow-ticket-row{display:grid;grid-template-columns:22px 1fr auto;align-items:center;gap:12px;width:100%;border:1px solid var(--f-line);border-radius:12px;padding:15px;background:var(--f-panel);color:#fff;text-align:left;cursor:pointer;transition:border-color .18s,background .18s,transform .18s}.flow-ticket-row:hover,.flow-ticket-row.is-selected{border-color:var(--f-blue);background:linear-gradient(90deg,rgba(41,220,255,.13),var(--f-panel))}.flow-ticket-row.is-sold{opacity:.52;cursor:not-allowed}.flow-ticket-radio{display:grid;width:20px;height:20px;place-items:center;border:2px solid #6590ac;border-radius:50%}.flow-ticket-row.is-selected .flow-ticket-radio{border-color:var(--f-blue)}.flow-ticket-row.is-selected .flow-ticket-radio i{width:9px;height:9px;border-radius:50%;background:var(--f-blue)}.flow-ticket-copy strong,.flow-ticket-price{display:block;font-size:14px}.flow-ticket-copy small,.flow-ticket-price small{display:block;margin-top:4px;color:#8faec2;font-size:11px}.flow-ticket-price{color:#a9f4ff;font-weight:800;text-align:right}.flow-quantity{display:flex;align-items:center;justify-content:space-between;border:1px dashed #385d78;border-radius:12px;padding:14px;background:#07111e}.flow-quantity p{margin:0;color:#fff;font-size:13px;font-weight:700}.flow-quantity span{display:block;margin-top:3px;color:#8faec2;font-size:11px}.flow-stepper{display:flex;align-items:center}.flow-stepper button,.flow-stepper b{display:grid;width:34px;height:34px;place-items:center;border:1px solid #385d78;background:#11243a;color:#fff;font-size:18px}.flow-stepper button{cursor:pointer}.flow-stepper button:disabled{opacity:.35;cursor:not-allowed}.flow-stepper b{border-inline:0;color:#a9f4ff;font-size:14px}
  .flow-cart{position:sticky;top:95px;align-self:start;overflow:hidden;border:1px solid #2d668b;border-radius:16px;background:var(--f-panel);box-shadow:0 24px 60px rgba(0,0,0,.35)}.flow-cart-top{padding:20px 22px;border-bottom:1px dashed #3a6684;background:linear-gradient(135deg,#0f2c46,#0b1725)}.flow-cart-top p{margin:0;color:#a9f4ff;font-size:9px;font-weight:800;letter-spacing:.14em;text-transform:uppercase}.flow-cart-top h2{margin:5px 0 0;font-family:'Bebas Neue',Impact,sans-serif;font-size:1.9rem;font-weight:400;letter-spacing:.02em}.flow-cart-body{display:grid;gap:16px;padding:20px}.flow-step{display:flex;justify-content:space-between;gap:12px;border-radius:8px;padding:10px;background:#10243a;color:#b8d5e6;font-size:11px}.flow-step b{color:#fff;font-weight:700;text-align:right}.flow-field>span,.flow-extra>p{display:block;margin-bottom:7px;color:#b8d5e6;font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase}.flow-field input,.flow-extra input{width:100%;border:1px solid #416783;border-radius:8px;padding:12px;background:#050b14;color:#fff;font:13px 'DM Sans',sans-serif;outline:0}.flow-field input:focus,.flow-extra input:focus{border-color:var(--f-blue)}.flow-field small{display:block;margin-top:5px;color:#829fb4;font-size:10px}.flow-extra{display:grid;gap:7px}.flow-total{display:grid;gap:9px;border-top:1px dashed #3a6684;border-bottom:1px dashed #3a6684;padding:14px 0}.flow-total>div{display:flex;justify-content:space-between;gap:12px;color:#b8d5e6;font-size:12px}.flow-total b{font-weight:600;color:#fff}.flow-total .flow-grand{align-items:end;padding-top:5px}.flow-grand strong{color:#a9f4ff;font-family:'Bebas Neue',Impact,sans-serif;font-size:1.9rem;font-weight:400;letter-spacing:.02em}.flow-error{margin:0;border:1px solid rgba(255,90,90,.5);border-radius:8px;padding:9px;color:#ffb4b4;font-size:12px}.flow-whatsapp{border:0;border-radius:8px;padding:15px;background:var(--f-blue);color:#04151d;font:800 13px 'DM Sans',sans-serif;cursor:pointer}.flow-whatsapp:disabled{opacity:.55;cursor:not-allowed}.flow-note{margin:0;color:#94afc0;font-size:10px;line-height:1.55;text-align:center}.flow-success{padding:28px;text-align:center}.flow-success i{display:grid;width:50px;height:50px;place-items:center;margin:auto;border:1px solid var(--f-blue);border-radius:50%;color:var(--f-blue);font-size:22px;font-style:normal}.flow-success h3{margin:15px 0 8px;font-family:'Bebas Neue',Impact,sans-serif;font-size:1.8rem;font-weight:400}.flow-success p{color:#a8c4d6;font-size:12px;line-height:1.65}.flow-success button{width:100%;margin-top:17px;border:1px solid #3a6684;border-radius:8px;padding:11px;background:transparent;color:#fff;cursor:pointer}
  @media(max-width:900px){.flow-wrap{grid-template-columns:1fr}.flow-cart{position:static}.flow-info{grid-template-columns:repeat(3,1fr)}}@media(max-width:600px){.flow-page{padding-top:84px;overflow-x:hidden}.flow-hero{height:215px;border-bottom:4px solid #080609;box-shadow:0 -16px 28px rgba(0,0,0,.78)}.flow-hero::after{position:absolute;z-index:1;top:0;right:0;left:0;height:48px;content:'';background:linear-gradient(180deg,rgba(0,0,0,.84),rgba(0,0,0,0));pointer-events:none}.flow-hero>button{top:13px;left:13px;padding:7px 11px;font-size:11px}.flow-hero>span{left:15px;bottom:13px;font-size:8px}.flow-wrap{padding-top:19px;padding-bottom:45px;gap:24px}.flow-event-title h1{font-size:2.35rem}.flow-event-title>div{display:grid;gap:5px;margin-top:10px;font-size:11px}.flow-tabs{margin:18px 0 13px;padding:4px}.flow-tabs a{padding:8px 4px;font-size:11px}.flow-info{grid-template-columns:1fr;gap:6px}.flow-info>div{display:flex;min-height:0;align-items:center;justify-content:space-between;padding:11px 13px}.flow-info strong{margin:0;font-size:11px;text-align:right}.flow-section{margin-top:27px}.flow-section h2{font-size:1.7rem}.flow-ticket-row{grid-template-columns:18px 1fr auto;gap:9px;padding:12px}.flow-ticket-copy strong,.flow-ticket-price{font-size:12px}.flow-ticket-copy small,.flow-ticket-price small{font-size:9px}.flow-quantity{padding:11px}.flow-stepper button,.flow-stepper b{width:31px;height:31px}.flow-cart{border-radius:14px}.flow-cart-top{padding:16px 17px}.flow-cart-body{gap:13px;padding:16px}.flow-field input,.flow-extra input{font-size:16px}.flow-whatsapp{padding:14px}.flow-note{font-size:10px}}
  #tickets, #details { scroll-margin-top: 104px; }
  /* ── Share button ── */
  .flow-hero>div.flow-hero-actions { position:absolute; z-index:3; inset:24px 24px auto auto; width:auto;height:auto;background:none; }
  .flow-ticket-price small s{color:#a2b5c8}
  .flow-hero>div.flow-hero-actions .flow-share-btn{position:static}
  .flow-hero>div:first-child{background:radial-gradient(ellipse at 75% 0%,#074460,transparent 72%),repeating-radial-gradient(circle at 90% 10%,#143853 0 1px,#081724 2px 18px)}

  .flow-share-btn { position:static; border:1px solid rgba(255,255,255,.22); border-radius:999px; padding:9px 14px; background:rgba(9,7,13,.78); color:#fff; font:600 12px 'DM Sans',sans-serif; cursor:pointer; backdrop-filter:blur(6px); transition:background .18s,border-color .18s; }
  .flow-share-btn:hover { background:rgba(41,220,255,.15); border-color:var(--f-blue); color:var(--f-blue); }
  /* ── Countdown cell in flow-info ── */
  .flow-countdown strong { color:var(--f-blue)!important; }
  /* ── Order reference box ── */
  .flow-order-ref { margin:14px 0; border:1px solid rgba(41,220,255,.3); border-radius:10px; padding:12px 16px; background:rgba(41,220,255,.07); text-align:center; }
  .flow-order-ref p { margin:0 0 4px; color:#a9f4ff; font-size:9px; font-weight:800; letter-spacing:.13em; text-transform:uppercase; }
  .flow-order-ref strong { color:#fff; font-family:'Bebas Neue',Impact,sans-serif; font-size:1.6rem; letter-spacing:.1em; }
  @media(max-width:600px){.flow-hero>div.flow-hero-actions{top:13px;right:13px}.flow-share-btn{padding:7px 11px;font-size:11px}}
`

async function prepareProof(file) {
  if (!['image/png','image/jpeg'].includes(file.type) || file.size>16000000) {
    if (file.size<=4*1024*1024) return file
    throw new Error('Please select a smaller JPG or PNG (under 4 MB).')
  }
  // Compress any screenshot > 350 KB client-side to save buyer mobile data & Supabase Storage
  if (file.size <= 350 * 1024 || !window.createImageBitmap) return file
  const image=await createImageBitmap(file)
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,1600/Math.max(image.width,image.height))
  canvas.width=Math.round(image.width*scale)
  canvas.height=Math.round(image.height*scale)
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.drawImage(image,0,0,canvas.width,canvas.height)
  image.close()
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.78))
  if (!blob || blob.size>4*1024*1024) throw new Error('Please select a screenshot under 4 MB.')
  return new File([blob],'proof.jpg',{type:'image/jpeg'})
}
