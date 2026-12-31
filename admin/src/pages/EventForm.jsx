import { useEffect, useState, useRef } from 'react'
import { useParams, useNavigate }      from 'react-router-dom'
import { getAdminEvents, createEvent, updateEvent, deleteCategory, getEventPromos, createEventPromo, toggleEventPromo, deleteEventPromo, getEventWaitlist, notifyEventWaitlist, uploadEventArtwork } from '../lib/api'

const EMPTY_CAT      = { name: '', price: '', service_fee: '220', people_per_package:'1', fee_discount:'0', total_seats: '' }
const EMPTY_DISCOUNT = { id: null, label: '', type: 'flat', value: '' }

function emptyForm() {
  return {
    name:        '',
    description: '',
    image_file:  null,
    image_url:   '',
    date:        '',
    time:        '',
    end_time:    '',
    venue:       '',
    is_active:   true,
    is_featured: false,
    categories:  [{ ...EMPTY_CAT }],
    discounts:   [],
    whatsapp_enabled:               true,
    event_type:'', early_percent:'',early_limit:'',early_until:'',
    dynamic_qr: false,
    direct_transfer_enabled:        false,
    direct_transfer_method:         '',
    direct_transfer_account_title:  '',
    direct_transfer_account_number: '',
    direct_transfer_instructions:   '',
    direct_transfer_hold_minutes:   '30',
    max_tickets_per_order:          '10',
    sales_close_at:                 '',
    group_min_qty:                  '',
    group_discount_percent:         '',
  }
}

const MONTHS = ['January','February','March','April','May','June',
                'July','August','September','October','November','December']
const DAYS   = ['Su','Mo','Tu','We','Th','Fr','Sa']

function buildCalendar(year, month) {
  const first     = new Date(year, month, 1).getDay()
  const daysInMon = new Date(year, month + 1, 0).getDate()
  const cells     = []
  for (let i = 0; i < first; i++) cells.push(null)
  for (let d = 1; d <= daysInMon; d++) cells.push(d)
  return cells
}

function toDateStr(year, month, day) {
  return `${year}-${String(month + 1).padStart(2,'0')}-${String(day).padStart(2,'0')}`
}

export default function EventForm() {
  const { id }   = useParams()
  const navigate = useNavigate()
  const isEdit   = Boolean(id)

  const [form,    setForm]    = useState(emptyForm())
  const [loading, setLoading] = useState(isEdit)
  const [saving,  setSaving]  = useState(false)
  const [error,   setError]   = useState(null)
  const [success, setSuccess] = useState(false)

  // Promo codes & Waitlist (edit mode)
  const [promos,      setPromos]      = useState([])
  const [waitlist,    setWaitlist]    = useState([])
  const [promoForm,   setPromoForm]   = useState({ code: '', discountType: 'percent', discountValue: '', maxUses: '', minQuantity: '1', expiresAt: '' })
  const [promoSaving, setPromoSaving] = useState(false)
  const [uploadingArt, setUploadingArt] = useState(false)

  const [showCal,       setShowCal]       = useState(false)
  const [showTime,      setShowTime]      = useState(false)
  const [showEndTime,   setShowEndTime]   = useState(false)
  const [calAnchor,     setCalAnchor]     = useState(null)
  const [timeAnchor,    setTimeAnchor]    = useState(null)
  const [endTimeAnchor, setEndTimeAnchor] = useState(null)
  const [calYear,       setCalYear]       = useState(new Date().getFullYear())
  const [calMonth,      setCalMonth]      = useState(new Date().getMonth())

  const [timeH, setTimeH] = useState('12')
  const [timeM, setTimeM] = useState('00')
  const [timeP, setTimeP] = useState('PM')

  const [endTimeH, setEndTimeH] = useState('12')
  const [endTimeM, setEndTimeM] = useState('00')
  const [endTimeP, setEndTimeP] = useState('PM')

  const [dragOver, setDragOver] = useState(false)

  const calRef        = useRef(null)
  const timeRef       = useRef(null)
  const endTimeRef    = useRef(null)
  const calBtnRef     = useRef(null)
  const timeBtnRef    = useRef(null)
  const endTimeBtnRef = useRef(null)
  const fileInputRef  = useRef(null)

  const today = new Date(); today.setHours(0,0,0,0)
  const todayStr = toDateStr(today.getFullYear(), today.getMonth(), today.getDate())

  // ── Close popups on outside click ───────────────────────
  useEffect(() => {
    function handler(e) {
      if (calRef.current && !calRef.current.contains(e.target) && calBtnRef.current && !calBtnRef.current.contains(e.target)) setShowCal(false)
      if (timeRef.current && !timeRef.current.contains(e.target) && timeBtnRef.current && !timeBtnRef.current.contains(e.target)) setShowTime(false)
      if (endTimeRef.current && !endTimeRef.current.contains(e.target) && endTimeBtnRef.current && !endTimeBtnRef.current.contains(e.target)) setShowEndTime(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // ── Close popups on scroll ───────────────────────────────
  useEffect(() => {
    const close = () => { setShowCal(false); setShowTime(false); setShowEndTime(false) }
    window.addEventListener('scroll', close, true)
    return () => window.removeEventListener('scroll', close, true)
  }, [])

  // ── Load existing event ──────────────────────────────────
  useEffect(() => {
    if (!isEdit) return
    getAdminEvents()
      .then(events => {
        const event = events.find(e => e.id === id)
        if (!event) throw new Error('Event not found')
        const dt   = new Date(Date.parse(event.date)+18000000)
        const date = dt.toISOString().slice(0, 10)
        const time = dt.toISOString().slice(11,16)
        setCalYear(dt.getUTCFullYear())
        setCalMonth(dt.getUTCMonth())
        // Sync start time picker selects
        let h = dt.getUTCHours()
        const ampm = h >= 12 ? 'PM' : 'AM'
        if (h > 12) h -= 12
        if (h === 0) h = 12
        setTimeH(String(h).padStart(2,'00'))
        setTimeM(String(dt.getUTCMinutes()).padStart(2,'00'))
        setTimeP(ampm)
        // Sync end time picker selects
        let end_time = ''
        if (event.end_time) {
          const edt = new Date(Date.parse(event.end_time)+18000000)
          end_time = edt.toISOString().slice(11,16)
          let eh = edt.getUTCHours()
          const eampm = eh >= 12 ? 'PM' : 'AM'
          if (eh > 12) eh -= 12
          if (eh === 0) eh = 12
          setEndTimeH(String(eh).padStart(2,'00'))
          setEndTimeM(String(edt.getUTCMinutes()).padStart(2,'00'))
          setEndTimeP(eampm)
        }
        setForm({
          name:        event.name        || '',
          description: event.description || '',
          image_file:  null,
          image_url:   event.image_url   || '',
          date, time,
          end_time,
          venue:       event.venue       || '',
          is_active:   event.is_active   ?? true,
          is_featured: event.is_featured ?? false,
          categories:  event.seat_categories?.length
            ? event.seat_categories.map(c => ({
                id:          c.id,
                name:        c.name,
                price:       String(c.price),
                service_fee: String(c.service_fee ?? 220),
                people_per_package:String(c.people_per_package??1),
                fee_discount:String(c.fee_discount??0),
                is_hidden:!!c.is_hidden, unlock_code:c.unlock_code||'', price_phases:c.price_phases||[],
                total_seats: String(c.total_seats),
                sold_seats:  c.sold_seats,
              }))
            : [{ ...EMPTY_CAT }],
          discounts: (event.discounts || []).map(d => ({ ...d, value: String(d.value) })),
          whatsapp_enabled:               event.whatsapp_enabled ?? true,
          event_type:event.event_type||'',early_percent:event.early_percent||'',early_limit:event.early_limit||'',
          early_until:event.early_until?new Date(Date.parse(event.early_until)+18000000).toISOString().slice(0,16):'',
          dynamic_qr: !!event.dynamic_qr,
          direct_transfer_enabled:        event.direct_transfer_enabled ?? false,
          direct_transfer_method:         event.direct_transfer_method || '',
          direct_transfer_account_title:  event.direct_transfer_account_title || '',
          direct_transfer_account_number: event.direct_transfer_account_number || '',
          direct_transfer_instructions:   event.direct_transfer_instructions || '',
          direct_transfer_hold_minutes:   String(event.direct_transfer_hold_minutes ?? 30),
          max_tickets_per_order:          String(event.max_tickets_per_order ?? 10),
          sales_close_at:                 event.sales_close_at ? new Date(event.sales_close_at).toISOString().slice(0, 16) : '',
        })
      })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false))

    getEventPromos(id).then(setPromos).catch(() => {})
    getEventWaitlist(id).then(setWaitlist).catch(() => {})
  }, [id, isEdit])

  // ── Field handlers ───────────────────────────────────────
  function handleField(e) {
    const { name, value, type, checked } = e.target
    setForm(f => ({ ...f, [name]: type === 'checkbox' ? checked : value }))
  }

  function handleCatField(index, e) {
    const { name, value } = e.target
    setForm(f => ({
      ...f,
      categories: f.categories.map((c, i) => i === index ? { ...c, [name]: value } : c),
    }))
  }

  function addCategory() {
    setForm(f => ({ ...f, categories: [...f.categories, { ...EMPTY_CAT }] }))
  }

  function handleDiscountField(index, e) {
    const { name, value } = e.target
    setForm(f => ({
      ...f,
      discounts: f.discounts.map((d, i) => i === index ? { ...d, [name]: value } : d),
    }))
  }

  function addDiscount() {
    setForm(f => ({
      ...f,
      discounts: [...f.discounts, { ...EMPTY_DISCOUNT, id: `new-${Date.now()}` }],
    }))
  }

  function removeDiscount(index) {
    setForm(f => ({ ...f, discounts: f.discounts.filter((_, i) => i !== index) }))
  }

  async function removeCategory(index) {
    const cat = form.categories[index]
    if (cat.id) {
      if (!window.confirm(`Delete category "${cat.name}"? This cannot be undone.`)) return
      try { await deleteCategory(id, cat.id) }
      catch (err) { alert(`Failed to delete category: ${err.message}`); return }
    }
    setForm(f => ({ ...f, categories: f.categories.filter((_, i) => i !== index) }))
  }

  function moveCategory(index, dir) {
    const target = index + dir
    setForm(f => {
      if (target < 0 || target >= f.categories.length) return f
      const next = [...f.categories]
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      return { ...f, categories: next }
    })
  }

  async function handleAddPromo(e) {
    e.preventDefault()
    if (!promoForm.code.trim() || !promoForm.discountValue) return
    const draft = {
      code:          promoForm.code.trim().toUpperCase(),
      discountType:  promoForm.discountType,
      discountValue: Number(promoForm.discountValue),
      maxUses:       promoForm.maxUses ? Number(promoForm.maxUses) : null,
      minQuantity:   promoForm.minQuantity ? Math.max(1, Number(promoForm.minQuantity)) : 1,
      expiresAt:     promoForm.expiresAt || null,
    }
    if (!isEdit) {
      setPromos(prev => [{ id: `draft-${Date.now()}`, ...draft, discount_type: draft.discountType, discount_value: draft.discountValue, max_uses: draft.maxUses, expires_at: draft.expiresAt, used_count: 0, is_active: true }, ...prev])
      setPromoForm({ code: '', discountType: 'percent', discountValue: '', maxUses: '', expiresAt: '' })
      return
    }
    setPromoSaving(true)
    try {
      const created = await createEventPromo(id, draft)
      setPromos(prev => [created, ...prev])
      setPromoForm({ code: '', discountType: 'percent', discountValue: '', maxUses: '', expiresAt: '' })
    } catch (err) {
      alert(`Failed to create promo: ${err.message}`)
    } finally {
      setPromoSaving(false)
    }
  }

  // ── Calendar ─────────────────────────────────────────────
  function openCal(e) {
    const r = e.currentTarget.getBoundingClientRect()
    setCalAnchor({ top: r.bottom + 6, left: r.left })
    setShowTime(false)
    setShowCal(v => !v)
  }

  function selectDay(day) {
    if (!day) return
    const chosen = new Date(calYear, calMonth, day)
    if (chosen < today) return
    setForm(f => ({ ...f, date: toDateStr(calYear, calMonth, day) }))
    setShowCal(false)
  }

  function prevMonth() {
    if (calMonth === 0) { setCalYear(y => y - 1); setCalMonth(11) }
    else setCalMonth(m => m - 1)
  }

  function nextMonth() {
    if (calMonth === 11) { setCalYear(y => y + 1); setCalMonth(0) }
    else setCalMonth(m => m + 1)
  }

  const isPrevDisabled = () => {
    const now = new Date()
    return calYear < now.getFullYear() ||
      (calYear === now.getFullYear() && calMonth <= now.getMonth())
  }

  // ── Time picker ──────────────────────────────────────────
  function openTime(e) {
    const r = e.currentTarget.getBoundingClientRect()
    setTimeAnchor({ top: r.bottom + 6, left: r.left })
    setShowCal(false); setShowEndTime(false)
    setShowTime(v => !v)
  }

  function applyTime() {
    let h = parseInt(timeH)
    if (timeP === 'PM' && h !== 12) h += 12
    if (timeP === 'AM' && h === 12) h = 0
    const val = `${String(h).padStart(2,'0')}:${timeM}`
    setForm(f => ({ ...f, time: val }))
    setShowTime(false)
  }

  function openEndTime(e) {
    const r = e.currentTarget.getBoundingClientRect()
    setEndTimeAnchor({ top: r.bottom + 6, left: r.left })
    setShowCal(false); setShowTime(false)
    setShowEndTime(v => !v)
  }

  function applyEndTime() {
    let h = parseInt(endTimeH)
    if (endTimeP === 'PM' && h !== 12) h += 12
    if (endTimeP === 'AM' && h === 12) h = 0
    const val = `${String(h).padStart(2,'0')}:${endTimeM}`
    setForm(f => ({ ...f, end_time: val }))
    setShowEndTime(false)
  }

  function clearEndTime() {
    setForm(f => ({ ...f, end_time: '' }))
    setEndTimeH('12'); setEndTimeM('00'); setEndTimeP('PM')
  }

  function displayTime(val) {
    if (!val) return ''
    const [hStr, mStr] = val.split(':')
    let h = parseInt(hStr)
    const ampm = h >= 12 ? 'PM' : 'AM'
    if (h > 12) h -= 12
    if (h === 0) h = 12
    return `${h}:${mStr} ${ampm}`
  }

  // ── Image upload (5 MB max, optimized WebP/JPEG -> Supabase Storage) ──
  async function handleImageFile(file) {
    if (!file || !file.type.startsWith('image/')) return
    if (file.size > 5 * 1024 * 1024) {
      setError('Event artwork image must be 5 MB or smaller.')
      return
    }
    setError(null)
    setUploadingArt(true)
    try {
      let uploadFile = file
      if (file.size > 300 * 1024 && window.createImageBitmap) {
        try {
          const bmp = await createImageBitmap(file)
          const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
          const canvas = document.createElement('canvas')
          canvas.width = Math.round(bmp.width * scale)
          canvas.height = Math.round(bmp.height * scale)
          canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height)
          bmp.close()
          const webpBlob = await new Promise(r => canvas.toBlob(r, 'image/webp', 0.82))
          if (webpBlob && webpBlob.size < file.size) {
            uploadFile = new File([webpBlob], 'banner.webp', { type: 'image/webp' })
          }
        } catch {}
      }
      const { url } = await uploadEventArtwork(uploadFile)
      setForm(f => ({ ...f, image_file: uploadFile, image_url: url }))
    } catch (err) {
      setError(`Artwork upload failed: ${err.message}`)
    } finally {
      setUploadingArt(false)
    }
  }

  function handleDrop(e) {
    e.preventDefault(); setDragOver(false)
    handleImageFile(e.dataTransfer.files[0])
  }

  // ── Validation ───────────────────────────────────────────
  function validate() {
    if (!form.name.trim())  return 'Event name is required.'
    if (!form.date)         return 'Event date is required.'
    if (!form.time)         return 'Event time is required.'
    if (!form.venue.trim()) return 'Venue is required.'
    for (let i = 0; i < form.categories.length; i++) {
      const c = form.categories[i]
      if (!c.name.trim())   return `Category ${i+1}: name is required.`
      if (!c.price || isNaN(Number(c.price)) || Number(c.price) < 0)
                            return `Category ${i+1}: valid price is required.`
      if (c.service_fee === '' || isNaN(Number(c.service_fee)) || Number(c.service_fee) < 0)
                            return `Category ${i+1}: service fee must be zero or more.`
      const size=Number(c.people_per_package), discount=Number(c.fee_discount)
      if(!Number.isInteger(size)||size<1||size>Math.min(50,Number(form.max_tickets_per_order||10))||size>Number(c.total_seats))
        return 'Check people per package for '+c.name+'. It must fit capacity and the maximum tickets per order.'
      if(!Number.isInteger(discount)||discount<0||discount>Number(c.service_fee))
        return 'Fee discount for '+c.name+' must be between 0 and the per-person fee.'
      if (!c.total_seats || isNaN(Number(c.total_seats)) || Number(c.total_seats) < 1)
                            return `Category ${i+1}: seat count must be at least 1.`
      if (c.sold_seats > 0 && Number(c.total_seats) < Number(c.sold_seats))
                            return `Category ${i+1}: total seats cannot be less than already sold (${c.sold_seats}).`
    }
    for (let i = 0; i < form.discounts.length; i++) {
      const d = form.discounts[i]
      if (!d.label.trim()) return `Discount ${i+1}: label is required.`
      if (!d.value || isNaN(Number(d.value)) || Number(d.value) <= 0)
                            return `Discount ${i+1}: a valid value is required.`
      if (d.type === 'percent' && Number(d.value) > 100)
                            return `Discount ${i+1}: percentage cannot exceed 100.`
    }
    if (!form.whatsapp_enabled && !form.direct_transfer_enabled) {
      return 'Enable at least one checkout method (WhatsApp or Direct Transfer).'
    }
    if (form.direct_transfer_enabled) {
      if (!form.direct_transfer_method.trim()) return 'Direct Transfer: receiving method is required (e.g. SadaPay, Meezan Bank, JazzCash).'
      if (!form.direct_transfer_account_title.trim()) return 'Direct Transfer: account title is required.'
      if (!form.direct_transfer_account_number.trim()) return 'Direct Transfer: account number / IBAN is required.'
    }
    return null
  }

  // ── Submit ───────────────────────────────────────────────
  async function handleSubmit(openPreview = false) {
    const validationError = validate()
    if (validationError) return setError(validationError)
    setError(null); setSaving(true)
    const datetime    = new Date(`${form.date}T${form.time}:00+05:00`).toISOString()
    const end_datetime = form.end_time ? new Date(`${form.date}T${form.end_time}:00+05:00`).toISOString() : null
    const payload = {
      name:        form.name.trim(),
      description: form.description.trim() || null,
      image_url:   form.image_url || null,
      date:        datetime,
      end_time:    end_datetime,
      venue:       form.venue.trim(),
      is_active:   form.is_active,
      is_featured: form.is_featured,
      categories:  form.categories.map((c, idx) => ({
        ...(c.id ? { id: c.id } : {}),
        name:        c.name.trim(),
        price:       Number(c.price),
        service_fee: Number(c.service_fee),
        people_per_package:Number(c.people_per_package), fee_discount:Number(c.fee_discount),
        is_hidden:!!c.is_hidden, unlock_code:c.unlock_code||null, price_phases:c.price_phases||[],
        total_seats: Number(c.total_seats),
        sort_order:  idx,
      })),
      discounts: form.discounts.map(d => ({
        id:    d.id,
        label: d.label.trim(),
        type:  d.type,
        value: Number(d.value),
      })),
      whatsapp_enabled:               Boolean(form.whatsapp_enabled),
      event_type:form.event_type,early_percent:Number(form.early_percent||0),
      early_limit:form.early_limit?Number(form.early_limit):null,
      early_until:form.early_until?new Date(form.early_until.slice(0,16)+':00+05:00').toISOString():null,
      dynamic_qr: !!form.dynamic_qr,
      direct_transfer_enabled:        Boolean(form.direct_transfer_enabled),
      direct_transfer_method:         form.direct_transfer_method.trim(),
      direct_transfer_account_title:  form.direct_transfer_account_title.trim(),
      direct_transfer_account_number: form.direct_transfer_account_number.trim(),
      direct_transfer_instructions:   form.direct_transfer_instructions.trim(),
      direct_transfer_hold_minutes:   Number(form.direct_transfer_hold_minutes || 30),
      max_tickets_per_order:          Number(form.max_tickets_per_order || 10),
      sales_close_at:                 form.sales_close_at ? new Date(form.sales_close_at).toISOString() : null,
      group_min_qty:                  Number(form.group_min_qty || 0),
      group_discount_percent:         Number(form.group_discount_percent || 0),
      ...(!isEdit && promos.length > 0 ? {
        promos: promos.map(p => ({
          code:          p.code,
          discountType:  p.discount_type,
          discountValue: p.discount_value,
          maxUses:       p.max_uses,
          expiresAt:     p.expires_at,
        })),
      } : {}),
    }
    try {
      const saved = isEdit ? await updateEvent(id, payload) : await createEvent(payload)
      setSuccess(true)
      if (openPreview && saved?.id) {
        const clientOrigin = import.meta.env.VITE_CLIENT_URL || 'http://localhost:5173'
        const previewSlug = String(saved.name || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || saved.id
        window.open(`${clientOrigin}/events/${previewSlug}`, '_blank', 'noopener,noreferrer')
      }
      setTimeout(() => navigate('/events'), 1200)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const cells = buildCalendar(calYear, calMonth)

  if (loading) return (
    <div style={{ display:'flex', justifyContent:'center', padding:'100px 0' }}>
      <div className="spinner" />
    </div>
  )

  return (
    <div className="admin-form-page" style={{ padding:'36px 40px', maxWidth:'880px' }}>

      {/* ── Page header ── */}
      <div style={{ marginBottom:'36px' }}>
        <button onClick={() => navigate('/events')} style={{
          background:'none', border:'none', color:'var(--gray-mid)',
          fontSize:'13px', cursor:'pointer', padding:'0', marginBottom:'16px',
          display:'flex', alignItems:'center', gap:'6px',
        }}>
          ← Back to Events
        </button>
        <p style={{
          color:'var(--gray-mid)', fontSize:'11px', fontWeight:'600',
          letterSpacing:'2px', textTransform:'uppercase', marginBottom:'6px',
        }}>
          {isEdit ? 'Edit Event' : 'New Event'}
        </p>
        <h1 style={{
          fontFamily:'var(--font-display)', fontSize:'40px',
          letterSpacing:'3px', color:'var(--white)', lineHeight:'1',
        }}>
          {isEdit ? 'EDIT EVENT' : 'CREATE EVENT'}
        </h1>
      </div>

      {success && (
        <div style={{
          background:'rgba(34,197,94,0.1)', border:'1px solid rgba(34,197,94,0.3)',
          borderRadius:'10px', padding:'14px 18px', color:'#4ade80',
          fontSize:'14px', marginBottom:'24px', display:'flex', gap:'10px', alignItems:'center',
        }}>
          ✅ Event {isEdit ? 'updated' : 'created'} successfully. Redirecting...
        </div>
      )}

      {error && (
        <div style={{
          background:'rgba(239,68,68,0.08)', border:'1px solid rgba(239,68,68,0.25)',
          borderRadius:'10px', padding:'14px 18px', color:'#f87171',
          fontSize:'13px', marginBottom:'24px', display:'flex', gap:'10px', alignItems:'center',
        }}>
          ⚠️ {error}
        </div>
      )}

      <div style={{ display:'flex', flexDirection:'column', gap:'24px' }}>

        {/* ── BASIC INFO ── */}
        <Section title="BASIC INFO">
          <Field label="Event Name *">
            <input className="input" name="name"
              placeholder="e.g. Karachi Jazz Night 2025"
              value={form.name} onChange={handleField} />
          </Field>

          <Field label="Description">
            <textarea className="input" name="description"
              placeholder="Tell attendees what to expect..."
              value={form.description} onChange={handleField}
              rows={4} style={{ resize:'vertical', minHeight:'90px' }} />
          </Field>

          <Field label="Event Image">
            <div
              onDragOver={e => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => !form.image_url && fileInputRef.current?.click()}
              style={{
                border:`2px dashed ${dragOver ? 'var(--gold)' : 'rgba(255,255,255,0.12)'}`,
                borderRadius:'10px',
                background: dragOver ? 'rgba(245,158,11,0.05)' : 'var(--black-3)',
                transition:'all 0.2s',
                cursor: form.image_url ? 'default' : 'pointer',
                overflow:'hidden', minHeight:'140px',
                display:'flex', alignItems:'center', justifyContent:'center',
              }}
            >
              {form.image_url ? (
                <div style={{ position:'relative', width:'100%' }}>
                  <img src={form.image_url} alt="preview"
                    style={{ width:'100%', height:'200px', objectFit:'cover', display:'block' }}
                    onError={e => e.currentTarget.style.display = 'none'}
                  />
                  <div style={{ position:'absolute', top:'10px', right:'10px', display:'flex', gap:'8px' }}>
                    <button onClick={e => { e.stopPropagation(); fileInputRef.current?.click() }} style={{
                      background:'rgba(0,0,0,0.75)', border:'1px solid rgba(255,255,255,0.2)',
                      color:'var(--white)', fontSize:'12px', padding:'6px 14px',
                      borderRadius:'6px', cursor:'pointer', backdropFilter:'blur(6px)',
                    }}>Change</button>
                    <button onClick={e => { e.stopPropagation(); setForm(f => ({ ...f, image_file:null, image_url:'' })) }} style={{
                      background:'rgba(239,68,68,0.8)', border:'none',
                      color:'#fff', fontSize:'12px', padding:'6px 14px',
                      borderRadius:'6px', cursor:'pointer',
                    }}>Remove</button>
                  </div>
                </div>
              ) : (
                <div style={{ textAlign:'center', padding:'32px 20px' }}>
                  <div style={{ fontSize:'32px', marginBottom:'10px', opacity:0.4 }}>🖼️</div>
                  <p style={{ color:'var(--gray-light)', fontSize:'14px', marginBottom:'4px' }}>
                    Drag & drop an image here, or{' '}
                    <span style={{ color:'var(--gold)', textDecoration:'underline', cursor:'pointer' }}
                      onClick={() => fileInputRef.current?.click()}>browse</span>
                  </p>
                  <p style={{ color:'var(--gray-mid)', fontSize:'12px' }}>
                    PNG, JPG, WEBP — recommended 1200×600px
                  </p>
                </div>
              )}
            </div>
            <input ref={fileInputRef} type="file" accept="image/*"
              style={{ display:'none' }}
              onChange={e => handleImageFile(e.target.files[0])} />
          </Field>
        </Section>

        {/* ── DATE & VENUE ── */}
        <Section title="DATE & VENUE">
          <div className="compact-fields" style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'16px' }}>

            <Field label="Date *">
              <button ref={calBtnRef} type="button" onClick={openCal} style={{
                width:'100%', textAlign:'left', background:'var(--black-3)',
                border:`1px solid ${showCal ? 'rgba(245,158,11,0.5)' : 'rgba(255,255,255,0.1)'}`,
                borderRadius:'8px', padding:'11px 14px',
                color: form.date ? 'var(--white)' : 'var(--gray-mid)',
                fontSize:'14px', cursor:'pointer', display:'flex', alignItems:'center',
                justifyContent:'space-between', transition:'border-color 0.15s',
              }}>
                <span>{form.date
                  ? new Date(form.date + 'T00:00:00').toLocaleDateString('en-US', { month:'long', day:'numeric', year:'numeric' })
                  : 'Select date'
                }</span>
                <span style={{ opacity:0.5, fontSize:'16px' }}>📅</span>
              </button>
            </Field>

            <Field label="Time *">
              <button ref={timeBtnRef} type="button" onClick={openTime} style={{
                width:'100%', textAlign:'left', background:'var(--black-3)',
                border:`1px solid ${showTime ? 'rgba(245,158,11,0.5)' : 'rgba(255,255,255,0.1)'}`,
                borderRadius:'8px', padding:'11px 14px',
                color: form.time ? 'var(--white)' : 'var(--gray-mid)',
                fontSize:'14px', cursor:'pointer', display:'flex', alignItems:'center',
                justifyContent:'space-between', transition:'border-color 0.15s',
              }}>
                <span>{form.time ? displayTime(form.time) : 'Select time'}</span>
                <span style={{ opacity:0.5, fontSize:'16px' }}>🕐</span>
              </button>
            </Field>

            <Field label="End Time (optional)">
              <div style={{ display:'flex', gap:'8px', alignItems:'center' }}>
                <button ref={endTimeBtnRef} type="button" onClick={openEndTime} style={{
                  flex:1, textAlign:'left', background:'var(--black-3)',
                  border:`1px solid ${showEndTime ? 'rgba(245,158,11,0.5)' : 'rgba(255,255,255,0.1)'}`,
                  borderRadius:'8px', padding:'11px 14px',
                  color: form.end_time ? 'var(--white)' : 'var(--gray-mid)',
                  fontSize:'14px', cursor:'pointer', display:'flex', alignItems:'center',
                  justifyContent:'space-between', transition:'border-color 0.15s',
                }}>
                  <span>{form.end_time ? displayTime(form.end_time) : 'e.g. 9:00 PM'}</span>
                  <span style={{ opacity:0.5, fontSize:'16px' }}>🕐</span>
                </button>
                {form.end_time && (
                  <button type="button" onClick={clearEndTime} title="Clear end time" style={{
                    background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.1)',
                    borderRadius:'8px', padding:'11px 13px', color:'var(--gray-mid)',
                    fontSize:'13px', cursor:'pointer',
                  }}>✕</button>
                )}
              </div>
              <p style={{ marginTop:'5px', fontSize:'11px', color:'var(--gray-mid)' }}>
                Shown as "4:00 PM – 9:00 PM" on the event page. Leave blank to show start time only.
              </p>
            </Field>

          </div>

          <Field label="Venue *">
            <input className="input" name="venue"
              placeholder="e.g. Marriott Hotel, Karachi"
              value={form.venue} onChange={handleField} />
          </Field>

          {/* ── FEATURED TOGGLE ── */}
          <div style={{
            display:'flex', alignItems:'center', justifyContent:'space-between',
            border:'1px solid rgba(245,158,11,0.2)', borderRadius:'10px',
            padding:'14px 16px', background:'rgba(245,158,11,0.04)', marginTop:'8px',
          }}>
            <div>
              <p style={{ margin:0, fontWeight:700, fontSize:'13px', color:'var(--white)' }}>📌 Pin as Featured Event</p>
              <p style={{ margin:'3px 0 0', fontSize:'11px', color:'var(--gray-mid)', lineHeight:1.4 }}>
                Featured events appear first in the home banner carousel and as the highlighted card on the Events page.
                Only one event should be featured at a time.
              </p>
            </div>
            <div onClick={() => setForm(f => ({ ...f, is_featured: !f.is_featured }))} style={{
              position:'relative', width:'46px', height:'26px', borderRadius:'999px',
              cursor:'pointer', flexShrink:0, marginLeft:'16px',
              background: form.is_featured ? 'rgba(245,158,11,0.7)' : 'rgba(255,255,255,0.08)',
              border: form.is_featured ? '1px solid rgba(245,158,11,0.8)' : '1px solid rgba(255,255,255,0.12)',
              transition:'background 0.2s, border-color 0.2s',
            }}>
              <div style={{
                position:'absolute', top:'3px',
                left: form.is_featured ? '23px' : '3px',
                width:'18px', height:'18px', borderRadius:'50%',
                background: form.is_featured ? '#fff' : 'rgba(255,255,255,0.4)',
                transition:'left 0.2s',
              }} />
            </div>
          </div>

        </Section>

        {/* ── SEAT CATEGORIES ── */}
        <Section title="DISCOVERY & EARLY BIRD">
          <label>Event category
            <input className="input" placeholder="e.g. Concert" maxLength={50} list="genres" value={form.event_type} onChange={e=>setForm({...form,event_type:e.target.value})}/>
            <datalist id="genres">{['Concert','Comedy','Workshop','Festival','Sports','Business','Family','Exhibition'].map(g=><option key={g}>{g}</option>)}</datalist>
          </label>
          <p style={{margin:'20px 0 12px',lineHeight:1.6,color:'var(--gray-light)'}}>Early bird applies before discounts and promo codes. Set a deadline, a quota per ticket type, or both. Leave the percentage blank to switch off.</p>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,180px),1fr))',gap:12}}>
          {[['early_percent','Discount (%)'],['early_limit','First tickets per type'],['early_until','Ends at (PKT)']].map(([k,title])=><label key={k}>{title}
            <input className="input" type={k==='early_until'?'datetime-local':'number'} min={k==='early_until'?undefined:1} max={k==='early_percent'?100:undefined} value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value})}/>
          </label>)}</div>
          {Number(form.early_percent)>0&&<small style={{display:'block',marginTop:14,color:'var(--gold)'}}>Pending WhatsApp orders also use quota. Remove abandoned orders to release it.</small>}
        </Section>
        <Section title="SEAT CATEGORIES">
          <div style={{ display:'flex', flexDirection:'column', gap:'12px' }}>
            {form.categories.map((cat, i) => (
              <CategoryRow key={i} cat={cat} index={i}
                total={form.categories.length}
                onChange={handleCatField}
                onRemove={removeCategory}
                onMove={moveCategory} />
            ))}
          </div>
          <button onClick={addCategory} style={{
            marginTop:'10px', display:'flex', alignItems:'center', gap:'8px',
            background:'rgba(245,158,11,0.05)', border:'1px dashed rgba(245,158,11,0.25)',
            borderRadius:'8px', color:'var(--gold)', fontSize:'13px', fontWeight:'600',
            padding:'12px 20px', cursor:'pointer', width:'100%', justifyContent:'center',
            transition:'background 0.2s',
          }}
            onMouseEnter={e => e.currentTarget.style.background = 'rgba(245,158,11,0.1)'}
            onMouseLeave={e => e.currentTarget.style.background = 'rgba(245,158,11,0.05)'}
          >
            + Add Category


          </button>
        </Section>
{/* ── DISCOUNTS ── */}
        <Section title="DISCOUNTS">
          <div style={{ display:'flex', flexDirection:'column', gap:'12px' }}>
            {form.discounts.length === 0 && (
              <p style={{ color:'var(--gray-mid)', fontSize:'12px' }}>
                No discounts on this event. Add one below — it applies automatically
                at checkout, in the WhatsApp order message, and in reported revenue.
              </p>
            )}
            {form.discounts.map((d, i) => (
              <div key={d.id || i} style={{
                background:'var(--black-3)', border:'1px solid rgba(255,255,255,0.06)',
                borderRadius:'10px', padding:'16px',
                display:'grid', gridTemplateColumns:'2fr 1fr 1fr auto', gap:'12px', alignItems:'end',
              }}>
                <div>
                  <label style={catLabelStyle}>Label</label>
                  <input className="input" name="label"
                    placeholder="e.g. Early Bird, EID10"
                    value={d.label} onChange={e => handleDiscountField(i, e)} />
                </div>
                <div>
                  <label style={catLabelStyle}>Type</label>
                  <select className="input" name="type" value={d.type}
                    onChange={e => handleDiscountField(i, e)} style={{ cursor:'pointer' }}>
                    <option value="flat">Flat (PKR)</option>
                    <option value="percent">Percent (%)</option>
                  </select>
                </div>
                <div>
                  <label style={catLabelStyle}>
                    {d.type === 'percent' ? 'Percent' : 'Amount (PKR)'}
                  </label>
                  <input className="input" name="value" type="number"
                    placeholder={d.type === 'percent' ? '10' : '500'}
                    value={d.value} onChange={e => handleDiscountField(i, e)} min="0" />
                </div>
                <button onClick={() => removeDiscount(i)} style={{
                  background:'transparent', border:'1px solid rgba(239,68,68,0.2)',
                  color:'#f87171', fontSize:'12px', padding:'11px 14px',
                  borderRadius:'6px', cursor:'pointer', height:'42px',
                }}>
                  Remove
                </button>
              </div>
            ))}
          </div>
          <button onClick={addDiscount} style={{
            marginTop:'10px', display:'flex', alignItems:'center', gap:'8px',
            background:'rgba(245,158,11,0.05)', border:'1px dashed rgba(245,158,11,0.25)',
            borderRadius:'8px', color:'var(--gold)', fontSize:'13px', fontWeight:'600',
            padding:'12px 20px', cursor:'pointer', width:'100%', justifyContent:'center',
            transition:'background 0.2s',
          }}
            onMouseEnter={e => e.currentTarget.style.background = 'rgba(245,158,11,0.1)'}
            onMouseLeave={e => e.currentTarget.style.background = 'rgba(245,158,11,0.05)'}
          >
            + Add Discount
          </button>
        </Section>

        {/* ── VISIBILITY ── */}
        <Section title="VISIBILITY">
          <label style={{ display:'flex', alignItems:'center', gap:'14px', cursor:'pointer', userSelect:'none' }}>
            <div onClick={() => setForm(f => ({ ...f, is_active: !f.is_active }))} style={{
              width:'48px', height:'26px', borderRadius:'13px',
              background: form.is_active ? 'rgba(34,197,94,0.3)' : 'rgba(255,255,255,0.08)',
              border: form.is_active ? '1px solid rgba(34,197,94,0.5)' : '1px solid rgba(255,255,255,0.12)',
              position:'relative', transition:'all 0.2s', flexShrink:0, cursor:'pointer',
            }}>
              <div style={{
                position:'absolute', top:'3px', left: form.is_active ? '24px' : '3px',
                width:'18px', height:'18px', borderRadius:'50%',
                background: form.is_active ? '#4ade80' : 'var(--gray-dark)',
                transition:'left 0.2s, background 0.2s',
              }} />
            </div>
            <div>
              <p style={{ color:'var(--white)', fontSize:'14px', fontWeight:'500' }}>
                {form.is_active ? 'Publicly visible' : 'Hidden from public'}
              </p>
              <p style={{ color:'var(--gray-mid)', fontSize:'12px', marginTop:'2px' }}>
                {form.is_active
                  ? 'This event will appear on the client site'
                  : 'Only admins can see this event'}
              </p>
            </div>
          </label>
        </Section>

        {/* ── 6. Checkout Options (WhatsApp & Direct Transfer) ── */}
        <Section number="06" title="Checkout Payment Options">
          <label style={{ display:'flex', alignItems:'center', gap:'14px', cursor:'pointer', marginBottom:'18px', paddingBottom:'16px', borderBottom:'1px solid rgba(255,255,255,0.06)' }}>
            <div onClick={() => setForm(f => ({ ...f, whatsapp_enabled: !f.whatsapp_enabled }))} style={{
              width:'46px', height:'26px', borderRadius:'20px',
              background: form.whatsapp_enabled ? 'rgba(37,211,102,0.35)' : 'var(--black-3)',
              border: form.whatsapp_enabled ? '1px solid #25D366' : '1px solid rgba(255,255,255,0.12)',
              position:'relative', transition:'all 0.2s', flexShrink:0, cursor:'pointer',
            }}>
              <div style={{
                position:'absolute', top:'3px', left: form.whatsapp_enabled ? '24px' : '3px',
                width:'18px', height:'18px', borderRadius:'50%',
                background: form.whatsapp_enabled ? '#25D366' : 'var(--gray-dark)',
                transition:'left 0.2s, background 0.2s',
              }} />
            </div>
            <div>
              <p style={{ color:'var(--white)', fontSize:'14px', fontWeight:'500' }}>
                {form.whatsapp_enabled ? 'WhatsApp Ordering Enabled' : 'WhatsApp Ordering Disabled'}
              </p>
              <p style={{ color:'var(--gray-mid)', fontSize:'12px', marginTop:'2px' }}>
                Allow buyers to place orders and send payment proof via WhatsApp.
              </p>
            </div>
          </label>

          <label style={{display:'block',marginBottom:22,lineHeight:1.5}}>
            <input type="checkbox" checked={form.dynamic_qr} onChange={e=>setForm({...form,dynamic_qr:e.target.checked})}/> Live QR for new online tickets
            <small style={{display:'block',color:'var(--gold)'}}>Requires email and internet at entry. PDFs are receipts only. Existing, manual and PR tickets stay unchanged.</small>
          </label>
          <label style={{ display:'flex', alignItems:'center', gap:'14px', cursor:'pointer', marginBottom: form.direct_transfer_enabled ? '18px' : '0' }}>
            <div onClick={() => setForm(f => ({ ...f, direct_transfer_enabled: !f.direct_transfer_enabled }))} style={{
              width:'46px', height:'26px', borderRadius:'20px',
              background: form.direct_transfer_enabled ? 'rgba(245,158,11,0.35)' : 'var(--black-3)',
              border: form.direct_transfer_enabled ? '1px solid var(--gold)' : '1px solid rgba(255,255,255,0.12)',
              position:'relative', transition:'all 0.2s', flexShrink:0, cursor:'pointer',
            }}>
              <div style={{
                position:'absolute', top:'3px', left: form.direct_transfer_enabled ? '24px' : '3px',
                width:'18px', height:'18px', borderRadius:'50%',
                background: form.direct_transfer_enabled ? 'var(--gold)' : 'var(--gray-dark)',
                transition:'left 0.2s, background 0.2s',
              }} />
            </div>
            <div>
              <p style={{ color:'var(--white)', fontSize:'14px', fontWeight:'500' }}>
                {form.direct_transfer_enabled ? 'Direct Transfer Enabled' : 'Direct Transfer Disabled'}
              </p>
              <p style={{ color:'var(--gray-mid)', fontSize:'12px', marginTop:'2px' }}>
                Allow buyers to reserve tickets, pay via bank/wallet transfer, and upload their screenshot alongside WhatsApp checkout.
              </p>
            </div>
          </label>

          {form.direct_transfer_enabled && (
            <div style={{ display:'grid', gap:'14px', paddingTop:'4px' }}>
              <div className="compact-fields" style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'12px' }}>
                <Field label="Receiving Method *">
                  <input className="input" name="direct_transfer_method" value={form.direct_transfer_method} onChange={handleField} placeholder="e.g. Meezan Bank / SadaPay / JazzCash" />
                </Field>
                <Field label="Account Title *">
                  <input className="input" name="direct_transfer_account_title" value={form.direct_transfer_account_title} onChange={handleField} placeholder="e.g. Faisalabad Times" />
                </Field>
              </div>
              <Field label="Account Number / IBAN *">
                <input className="input" name="direct_transfer_account_number" value={form.direct_transfer_account_number} onChange={handleField} placeholder="e.g. PK12MEZN0001234567890123 or 0300-1234567" />
              </Field>
              <Field label="Extra Transfer Instructions (optional)">
                <input className="input" name="direct_transfer_instructions" value={form.direct_transfer_instructions} onChange={handleField} placeholder="e.g. Put your order reference in transfer remarks and upload screenshot." />
              </Field>
              <Field label="Seat Hold Timer (Minutes · 5 to 180)">
                <input className="input" name="direct_transfer_hold_minutes" type="number" min="5" max="180" value={form.direct_transfer_hold_minutes} onChange={handleField} placeholder="30" />
              </Field>
            </div>
          )}

          <div className="compact-fields" style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'12px', marginTop:'16px', paddingTop:'16px', borderTop:'1px solid rgba(255,255,255,0.06)' }}>
            <Field label="Max Tickets Per Order (1–50)">
              <input className="input" name="max_tickets_per_order" type="number" min="1" max="50" value={form.max_tickets_per_order} onChange={handleField} placeholder="10" />
            </Field>
            <Field label="Ticket Sales Close Time (Optional)">
              <input className="input" name="sales_close_at" type="datetime-local" value={form.sales_close_at} onChange={handleField} />
            </Field>
          </div>
          <div className="compact-fields" style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'12px', marginTop:'12px' }}>
            <Field label="Group Auto-Discount Min Qty (Optional)">
              <input className="input" name="group_min_qty" type="number" min="0" max="50" value={form.group_min_qty} onChange={handleField} placeholder="e.g. 4" />
            </Field>
            <Field label="Group Auto-Discount % (Optional)">
              <input className="input" name="group_discount_percent" type="number" min="0" max="100" value={form.group_discount_percent} onChange={handleField} placeholder="e.g. 10" />
            </Field>
          </div>
        </Section>

        {/* ── 7. Promo / Coupon Codes (Create & Edit Mode) ── */}
        <Section number="07" title="Promo / Coupon Codes">
            <form onSubmit={handleAddPromo} style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(120px, 1fr))', gap:'10px', alignItems:'end' }}>
              <div>
                <label style={catLabelStyle}>Code *</label>
                <input className="input" placeholder="e.g. FSD20" value={promoForm.code} onChange={e => setPromoForm(p => ({ ...p, code: e.target.value.toUpperCase() }))} required />
              </div>
              <div>
                <label style={catLabelStyle}>Type</label>
                <select className="input" value={promoForm.discountType} onChange={e => setPromoForm(p => ({ ...p, discountType: e.target.value }))}>
                  <option value="percent">Percent (%)</option>
                  <option value="flat">Flat (PKR)</option>
                </select>
              </div>
              <div>
                <label style={catLabelStyle}>Value *</label>
                <input className="input" type="number" min="1" placeholder="20" value={promoForm.discountValue} onChange={e => setPromoForm(p => ({ ...p, discountValue: e.target.value }))} required />
              </div>
              <div>
                <label style={catLabelStyle}>Max Uses</label>
                <input className="input" type="number" min="1" placeholder="Unlimited" value={promoForm.maxUses} onChange={e => setPromoForm(p => ({ ...p, maxUses: e.target.value }))} />
              </div>
              <div>
                <label style={catLabelStyle}>Min Tickets</label>
                <input className="input" type="number" min="1" placeholder="1" value={promoForm.minQuantity} onChange={e => setPromoForm(p => ({ ...p, minQuantity: e.target.value }))} />
              </div>
              <div>
                <label style={catLabelStyle}>Expiry Date</label>
                <input className="input" type="date" value={promoForm.expiresAt} onChange={e => setPromoForm(p => ({ ...p, expiresAt: e.target.value }))} />
              </div>
              <button type="submit" disabled={promoSaving} className="btn-gold" style={{ padding:'11px 14px', fontSize:'12px' }}>
                {promoSaving ? 'Adding…' : '+ Add Promo'}
              </button>
            </form>

            {promos.length > 0 && (
              <div style={{ display:'flex', flexDirection:'column', gap:'8px', marginTop:'8px' }}>
                {promos.map(p => (
                  <div key={p.id} style={{
                    display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:'10px',
                    background:'var(--black-3)', border:'1px solid rgba(255,255,255,0.06)', borderRadius:'8px', padding:'10px 14px',
                  }}>
                    <div>
                      <strong style={{ color:'var(--gold)', letterSpacing:'1px' }}>{p.code}</strong>
                      <span style={{ color:'var(--white)', fontSize:'12px', marginLeft:'10px' }}>
                        {p.discount_type === 'percent' ? `${p.discount_value}% OFF` : `PKR ${Number(p.discount_value).toLocaleString()} OFF`}
                      </span>
                      <span style={{ color:'var(--gray-mid)', fontSize:'11px', marginLeft:'10px' }}>
                        Used: {p.used_count || 0}{p.max_uses ? `/${p.max_uses}` : ' (∞)'}
                        {p.expires_at ? ` · Exp: ${new Date(p.expires_at).toLocaleDateString('en-PK')}` : ''}
                      </span>
                    </div>
                    <div style={{ display:'flex', gap:'8px' }}>
                      {isEdit && (
                        <button
                          type="button"
                          onClick={async () => {
                            const upd = await toggleEventPromo(p.id)
                            setPromos(prev => prev.map(x => x.id === p.id ? upd : x))
                          }}
                          style={{
                            background: p.is_active ? 'rgba(34,197,94,0.12)' : 'rgba(255,255,255,0.05)',
                            border: `1px solid ${p.is_active ? 'rgba(34,197,94,0.35)' : 'rgba(255,255,255,0.12)'}`,
                            color: p.is_active ? '#4ade80' : 'var(--gray-mid)', fontSize:'11px', padding:'4px 10px', borderRadius:'6px', cursor:'pointer',
                          }}
                        >
                          {p.is_active ? 'Active' : 'Paused'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          if (isEdit) await deleteEventPromo(p.id)
                          setPromos(prev => prev.filter(x => x.id !== p.id))
                        }}
                        style={{ background:'rgba(239,68,68,0.1)', border:'1px solid rgba(239,68,68,0.3)', color:'#f87171', fontSize:'11px', padding:'4px 10px', borderRadius:'6px', cursor:'pointer' }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>

        {/* ── 8. Sold-Out Waitlist (Edit Mode) ── */}
        {isEdit && (
          <Section number="08" title={`Sold-Out Waitlist (${waitlist.length})`}>
            {waitlist.length === 0 ? (
              <p style={{ color:'var(--gray-mid)', fontSize:'13px' }}>No waitlist signups yet. When a tier sells out, visitors can leave their contact details here.</p>
            ) : (
              <>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:'10px' }}>
                  <p style={{ color:'var(--gray-mid)', fontSize:'12px' }}>
                    {waitlist.filter(w => !w.notified).length} pending notification
                  </p>
                  <button
                    type="button"
                    disabled={waitlist.filter(w => !w.notified).length === 0}
                    onClick={async () => {
                      try {
                        const res = await notifyEventWaitlist(id)
                        alert(`Notified ${res.notified} waitlist user(s) via email!`)
                        getEventWaitlist(id).then(setWaitlist).catch(() => {})
                      } catch (err) {
                        alert(`Failed to notify waitlist: ${err.message}`)
                      }
                    }}
                    className="btn-gold"
                    style={{ fontSize:'12px', padding:'8px 14px', opacity: waitlist.filter(w => !w.notified).length === 0 ? 0.5 : 1 }}
                  >
                    📧 Notify Waitlist via Email
                  </button>
                </div>
                <div style={{ display:'flex', flexDirection:'column', gap:'8px', maxHeight:'220px', overflowY:'auto' }}>
                  {waitlist.map(w => (
                    <div key={w.id} style={{
                      display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:'8px',
                      background:'var(--black-3)', borderRadius:'8px', padding:'10px 14px', fontSize:'12px',
                    }}>
                      <div>
                        <strong style={{ color:'var(--white)' }}>{w.name}</strong>
                        <span style={{ color:'var(--gray-mid)', marginLeft:'8px' }}>{w.email}</span>
                        {w.phone && <span style={{ color:'var(--gray-mid)', marginLeft:'8px' }}>· {w.phone}</span>}
                      </div>
                      <div style={{ display:'flex', alignItems:'center', gap:'8px' }}>
                        <span style={{ color:'var(--gold)', fontSize:'11px', fontWeight:'600' }}>
                          {w.seat_categories?.name || 'Tier'}
                        </span>
                        <span style={{ fontSize:'10px', fontWeight:'700', color: w.notified ? '#4ade80' : 'var(--gray-mid)' }}>
                          {w.notified ? '✓ Notified' : 'Pending'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </Section>
        )}

        {/* ── Submit ── */}
        <div style={{ display:'flex', justifyContent:'flex-end', gap:'12px', paddingTop:'8px', flexWrap:'wrap' }}>
          <button onClick={() => navigate('/events')} className="btn-ghost" style={{ fontSize:'14px' }}>
            Cancel
          </button>
          <button onClick={() => handleSubmit(true)} disabled={saving} className="btn-ghost" style={{ fontSize:'14px', borderColor:'rgba(245,158,11,0.45)', color:'var(--gold)' }}>
            Save &amp; Preview ↗
          </button>
          <button onClick={() => handleSubmit(false)} disabled={saving} className="btn-gold"
            style={{
              fontSize:'14px', padding:'12px 32px',
              opacity: saving ? 0.7 : 1, cursor: saving ? 'not-allowed' : 'pointer',
            }}
          >
            {saving ? (
              <>
                <div style={{
                  width:'14px', height:'14px',
                  border:'2px solid rgba(0,0,0,0.3)', borderTop:'2px solid #000',
                  borderRadius:'50%', animation:'spin 0.7s linear infinite',
                }} />
                Saving...
              </>
            ) : (
              isEdit ? 'Save Changes →' : 'Create Event →'
            )}
          </button>
        </div>

      </div>

      {/* ── CALENDAR POPUP (fixed, outside all overflow containers) ── */}
      {showCal && calAnchor && (
        <div ref={calRef} style={{
          position:'fixed', top: calAnchor.top, left: calAnchor.left,
          zIndex:9999, background:'var(--black-2)',
          border:'1px solid rgba(255,255,255,0.1)',
          borderRadius:'12px', padding:'16px', width:'280px',
          boxShadow:'0 20px 60px rgba(0,0,0,0.6)',
        }}>
          {/* Month nav */}
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'14px' }}>
            <button onClick={prevMonth} disabled={isPrevDisabled()} style={{
              background:'none', border:'none',
              color: isPrevDisabled() ? 'rgba(255,255,255,0.15)' : 'var(--white)',
              fontSize:'20px', cursor: isPrevDisabled() ? 'not-allowed' : 'pointer', padding:'0 6px',
            }}>‹</button>
            <span style={{ color:'var(--white)', fontSize:'14px', fontWeight:'600' }}>
              {MONTHS[calMonth]} {calYear}
            </span>
            <button onClick={nextMonth} style={{
              background:'none', border:'none', color:'var(--white)',
              fontSize:'20px', cursor:'pointer', padding:'0 6px',
            }}>›</button>
          </div>

          {/* Day headers */}
          <div style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)', marginBottom:'6px' }}>
            {DAYS.map(d => (
              <div key={d} style={{
                textAlign:'center', color:'var(--gray-mid)',
                fontSize:'10px', fontWeight:'700', letterSpacing:'0.5px', padding:'4px 0',
              }}>{d}</div>
            ))}
          </div>

          {/* Day cells */}
          <div style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)', gap:'2px' }}>
            {cells.map((day, i) => {
              if (!day) return <div key={i} />
              const dateStr = toDateStr(calYear, calMonth, day)
              const isPast  = new Date(calYear, calMonth, day) < today
              const isSel   = dateStr === form.date
              const isToday = dateStr === todayStr
              return (
                <button key={i} onClick={() => selectDay(day)} disabled={isPast} style={{
                  background:   isSel ? 'var(--gold)' : isToday ? 'rgba(245,158,11,0.15)' : 'transparent',
                  border:       isToday && !isSel ? '1px solid rgba(245,158,11,0.4)' : '1px solid transparent',
                  borderRadius: '6px',
                  color:        isPast ? 'rgba(255,255,255,0.15)' : isSel ? '#000' : 'var(--white)',
                  fontSize:     '13px', padding:'6px 0',
                  cursor:       isPast ? 'not-allowed' : 'pointer',
                  fontWeight:   isSel ? '700' : '400',
                  transition:   'background 0.1s',
                }}>{day}</button>
              )
            })}
          </div>

          {/* Today shortcut */}
          <div style={{ borderTop:'1px solid rgba(255,255,255,0.06)', marginTop:'12px', paddingTop:'10px' }}>
            <button onClick={() => {
              const t = new Date(); t.setHours(0,0,0,0)
              setCalYear(t.getFullYear()); setCalMonth(t.getMonth())
              selectDay(t.getDate())
            }} style={{
              background:'none', border:'none', color:'var(--gold)',
              fontSize:'12px', cursor:'pointer', width:'100%', textAlign:'center',
            }}>
              Today
            </button>
          </div>
        </div>
      )}

      {/* ── TIME POPUP (fixed, outside all overflow containers) ── */}
      {showTime && timeAnchor && (
        <div ref={timeRef} style={{
          position:'fixed', top: timeAnchor.top, left: timeAnchor.left,
          zIndex:9999, background:'var(--black-2)',
          border:'1px solid rgba(255,255,255,0.1)',
          borderRadius:'12px', padding:'20px', width:'220px',
          boxShadow:'0 20px 60px rgba(0,0,0,0.6)',
        }}>
          <p style={{
            color:'var(--gray-mid)', fontSize:'10px', fontWeight:'700',
            letterSpacing:'1.5px', textTransform:'uppercase', marginBottom:'14px',
          }}>SELECT TIME</p>

          <div style={{ display:'flex', gap:'8px', alignItems:'center', marginBottom:'16px' }}>
            {/* Hours */}
            <div style={{ flex:1 }}>
              <p style={{ color:'var(--gray-mid)', fontSize:'10px', textAlign:'center', marginBottom:'6px' }}>HR</p>
              <select value={timeH} onChange={e => setTimeH(e.target.value)} style={{
                width:'100%', background:'var(--black-3)',
                border:'1px solid rgba(255,255,255,0.1)', borderRadius:'6px',
                color:'var(--white)', fontSize:'20px', fontWeight:'600',
                padding:'8px 4px', textAlign:'center', cursor:'pointer', appearance:'none',
              }}>
                {Array.from({length:12},(_,i) => String(i+1).padStart(2,'0')).map(h =>
                  <option key={h} value={h}>{h}</option>
                )}
              </select>
            </div>

            <span style={{ color:'var(--gold)', fontSize:'24px', fontWeight:'700', paddingTop:'18px' }}>:</span>

            {/* Minutes */}
            <div style={{ flex:1 }}>
              <p style={{ color:'var(--gray-mid)', fontSize:'10px', textAlign:'center', marginBottom:'6px' }}>MIN</p>
              <select value={timeM} onChange={e => setTimeM(e.target.value)} style={{
                width:'100%', background:'var(--black-3)',
                border:'1px solid rgba(255,255,255,0.1)', borderRadius:'6px',
                color:'var(--white)', fontSize:'20px', fontWeight:'600',
                padding:'8px 4px', textAlign:'center', cursor:'pointer', appearance:'none',
              }}>
                {['00','05','10','15','20','25','30','35','40','45','50','55'].map(m =>
                  <option key={m} value={m}>{m}</option>
                )}
              </select>
            </div>

            {/* AM/PM */}
            <div style={{ display:'flex', flexDirection:'column', gap:'4px', paddingTop:'18px' }}>
              {['AM','PM'].map(p => (
                <button key={p} onClick={() => setTimeP(p)} style={{
                  background:   timeP === p ? 'var(--gold)' : 'var(--black-3)',
                  border:       '1px solid rgba(255,255,255,0.1)',
                  borderRadius: '6px', color: timeP === p ? '#000' : 'var(--gray-mid)',
                  fontSize:'11px', fontWeight:'700', padding:'6px 8px', cursor:'pointer',
                  transition:'all 0.15s',
                }}>{p}</button>
              ))}
            </div>
          </div>

          <button onClick={applyTime} style={{
            width:'100%', background:'var(--gold)', border:'none',
            borderRadius:'8px', color:'#000', fontSize:'13px',
            fontWeight:'700', padding:'10px', cursor:'pointer', transition:'opacity 0.15s',
          }}
            onMouseEnter={e => e.currentTarget.style.opacity = '0.85'}
            onMouseLeave={e => e.currentTarget.style.opacity = '1'}
          >
            Confirm
          </button>
        </div>
      )}

      {/* ── END TIME POPUP ── */}
      {showEndTime && endTimeAnchor && (
        <div ref={endTimeRef} style={{
          position:'fixed', top: endTimeAnchor.top, left: endTimeAnchor.left,
          zIndex:9999, background:'var(--black-2)',
          border:'1px solid rgba(255,255,255,0.1)',
          borderRadius:'12px', padding:'20px', width:'220px',
          boxShadow:'0 20px 60px rgba(0,0,0,0.6)',
        }}>
          <p style={{
            color:'var(--gray-mid)', fontSize:'10px', fontWeight:'700',
            letterSpacing:'1.5px', textTransform:'uppercase', marginBottom:'14px',
          }}>END TIME</p>
          <div style={{ display:'flex', gap:'8px', alignItems:'center', marginBottom:'16px' }}>
            <div style={{ flex:1 }}>
              <p style={{ color:'var(--gray-mid)', fontSize:'10px', textAlign:'center', marginBottom:'6px' }}>HR</p>
              <select value={endTimeH} onChange={e => setEndTimeH(e.target.value)} style={{
                width:'100%', background:'var(--black-3)', border:'1px solid rgba(255,255,255,0.1)',
                borderRadius:'6px', color:'var(--white)', fontSize:'20px', fontWeight:'600',
                padding:'8px 4px', textAlign:'center', cursor:'pointer', appearance:'none',
              }}>
                {Array.from({length:12},(_,i) => String(i+1).padStart(2,'0')).map(h => <option key={h} value={h}>{h}</option>)}
              </select>
            </div>
            <span style={{ color:'var(--gold)', fontSize:'24px', fontWeight:'700', paddingTop:'18px' }}>:</span>
            <div style={{ flex:1 }}>
              <p style={{ color:'var(--gray-mid)', fontSize:'10px', textAlign:'center', marginBottom:'6px' }}>MIN</p>
              <select value={endTimeM} onChange={e => setEndTimeM(e.target.value)} style={{
                width:'100%', background:'var(--black-3)', border:'1px solid rgba(255,255,255,0.1)',
                borderRadius:'6px', color:'var(--white)', fontSize:'20px', fontWeight:'600',
                padding:'8px 4px', textAlign:'center', cursor:'pointer', appearance:'none',
              }}>
                {['00','05','10','15','20','25','30','35','40','45','50','55'].map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:'4px', paddingTop:'18px' }}>
              {['AM','PM'].map(p => (
                <button key={p} onClick={() => setEndTimeP(p)} style={{
                  background: endTimeP === p ? 'var(--gold)' : 'var(--black-3)',
                  border: '1px solid rgba(255,255,255,0.1)', borderRadius:'6px',
                  color: endTimeP === p ? '#000' : 'var(--gray-mid)',
                  fontSize:'11px', fontWeight:'700', padding:'6px 8px', cursor:'pointer',
                }}>{p}</button>
              ))}
            </div>
          </div>
          <button onClick={applyEndTime} style={{
            width:'100%', background:'var(--gold)', border:'none',
            borderRadius:'8px', color:'#000', fontSize:'13px',
            fontWeight:'700', padding:'10px', cursor:'pointer',
          }}
            onMouseEnter={e => e.currentTarget.style.opacity = '0.85'}
            onMouseLeave={e => e.currentTarget.style.opacity = '1'}
          >Confirm</button>
        </div>
      )}

    </div>
  )
}

// ── Section wrapper ──────────────────────────────────────────
function Section({ title, children }) {
  return (
    <div style={{
      background:'var(--black-2)', border:'1px solid rgba(255,255,255,0.06)',
      borderRadius:'12px', overflow:'visible',
    }}>
      <div style={{
        padding:'13px 24px', borderBottom:'1px solid rgba(255,255,255,0.06)',
        background:'var(--black-3)', borderRadius:'12px 12px 0 0',
      }}>
        <p style={{
          fontFamily:'var(--font-display)', fontSize:'11px',
          letterSpacing:'2.5px', color:'var(--gold)',
        }}>{title}</p>
      </div>
      <div style={{ padding:'24px', display:'flex', flexDirection:'column', gap:'18px' }}>
        {children}
      </div>
    </div>
  )
}

// ── Field wrapper ────────────────────────────────────────────
function Field({ label, children }) {
  return (
    <div>
      <label style={{
        display:'block', color:'var(--gray-light)', fontSize:'11px',
        fontWeight:'600', letterSpacing:'1px', textTransform:'uppercase', marginBottom:'8px',
      }}>
        {label}
      </label>
      {children}
    </div>
  )
}

// ── Category row ─────────────────────────────────────────────
function CategoryRow({ cat, index, total, onChange, onRemove, onMove }) {
  const hasSales = cat.sold_seats > 0
  return (
    <div style={{
      background:'var(--black-3)', border:'1px solid rgba(255,255,255,0.06)',
      borderRadius:'10px', padding:'16px',
    }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'14px' }}>
        <p style={{
          color:'var(--gray-mid)', fontSize:'11px', fontWeight:'600',
          letterSpacing:'1px', textTransform:'uppercase',
        }}>
          Category {index + 1}
          {hasSales && (
            <span style={{
              marginLeft:'8px', background:'rgba(245,158,11,0.1)', color:'var(--gold)',
              padding:'1px 8px', borderRadius:'10px', fontSize:'10px',
            }}>
              {cat.sold_seats} sold
            </span>
          )}
        </p>
        <div style={{ display:'flex', gap:'6px', alignItems:'center' }}>
          {total > 1 && (
            <>
              <button type="button" disabled={index === 0} onClick={() => onMove?.(index, -1)} title="Move up"
                style={{ background:'transparent', border:'1px solid rgba(255,255,255,0.12)', color:'var(--gray-light)', fontSize:'11px', padding:'3px 8px', borderRadius:'4px', cursor: index === 0 ? 'not-allowed' : 'pointer', opacity: index === 0 ? 0.35 : 1 }}>
                ↑
              </button>
              <button type="button" disabled={index === total - 1} onClick={() => onMove?.(index, 1)} title="Move down"
                style={{ background:'transparent', border:'1px solid rgba(255,255,255,0.12)', color:'var(--gray-light)', fontSize:'11px', padding:'3px 8px', borderRadius:'4px', cursor: index === total - 1 ? 'not-allowed' : 'pointer', opacity: index === total - 1 ? 0.35 : 1 }}>
                ↓
              </button>
            </>
          )}
          {total > 1 && (
            <button onClick={() => onRemove(index)} style={{
              background:'transparent', border:'1px solid rgba(239,68,68,0.2)',
              color:'#f87171', fontSize:'11px', padding:'4px 10px',
              borderRadius:'4px', cursor:'pointer', transition:'all 0.15s',
            }}
              onMouseEnter={e => e.currentTarget.style.background = 'rgba(239,68,68,0.1)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
            >
              Remove
            </button>
          )}
        </div>
      </div>
      <div className="compact-fields" style={{ display:'grid', gridTemplateColumns:'2fr 1fr 1fr 1fr', gap:'12px' }}>
        <div>
          <label style={catLabelStyle}>Category Name *</label>
          <input className="input" name="name"
            placeholder="e.g. VIP, General, Premium"
            value={cat.name} onChange={e => onChange(index, e)} />
        </div>
        <div>
          <label style={catLabelStyle}>{Number(cat.people_per_package)>1?'Package price (PKR)':'Price (PKR)'} *</label>
          <input className="input" name="price" type="number"
            placeholder="5000" value={cat.price}
            onChange={e => onChange(index, e)} min="0" />
        </div>
        <div>
          <label style={catLabelStyle}>Fee / person (PKR) *</label>
          <input className="input" name="service_fee" type="number"
            placeholder="220" value={cat.service_fee}
            onChange={e => onChange(index, e)} min="0" step="1" />
        </div>
        <div>
          <label style={catLabelStyle}>Total seats (people) *</label>
          <input className="input" name="total_seats" type="number"
            placeholder="100" value={cat.total_seats}
            onChange={e => onChange(index, e)} min={hasSales ? cat.sold_seats : 1}
            title={hasSales ? `Minimum ${cat.sold_seats} (already sold). You can increase seats anytime.` : ''} />
        </div>
      </div>
      <div className="package-settings compact-fields">
        <label>People per package
          <input className="input" type="number" min="1" max="50" step="1" name="people_per_package"
            value={cat.people_per_package} onChange={e=>onChange(index,e)} required/>
        </label>
        <label>Fee discount / person (PKR)
          <input className="input" type="number" min="0" max={Number(cat.service_fee)||0} step="1" name="fee_discount"
            value={cat.fee_discount} onChange={e=>onChange(index,e)} placeholder="0"/>
        </label>
        {Number(cat.people_per_package)>0 && <div>
          <strong>{Number(cat.people_per_package)} QR ticket(s) · PKR {Math.max(0,(Number(cat.service_fee)-Number(cat.fee_discount))*Number(cat.people_per_package)).toLocaleString()} fee per package</strong>
          <p>{Math.floor(Number(cat.total_seats||0)/Number(cat.people_per_package))} full packages at total capacity. Prices cover the whole package. Limits count people.</p>
        </div>}
      </div>
      <div style={{ display:'flex', flexWrap:'wrap', gap:'12px', alignItems:'center', marginTop:'10px', paddingTop:'10px', borderTop:'1px solid rgba(255,255,255,0.06)' }}>
        <label style={{ display:'flex', alignItems:'center', gap:'6px', fontSize:'12px', color:'var(--gray-light)', cursor:'pointer' }}>
          <input
            type="checkbox"
            checked={Boolean(cat.is_hidden)}
            onChange={e => onChange(index, { target: { name: 'is_hidden', value: e.target.checked } })}
          />
          Hidden / Invite-Only Tier (?unlock=code)
        </label>
        {cat.is_hidden && (
          <input
            className="input"
            name="unlock_code"
            placeholder="Unlock code (e.g. VIPDROP)"
            value={cat.unlock_code || ''}
            onChange={e => onChange(index, e)}
            style={{ width:'210px', padding:'6px 10px', fontSize:'12px' }}
          />
        )}
        <button
          type="button"
          onClick={() => {
            const next = [...(cat.price_phases || []), { label: `Phase ${(cat.price_phases?.length || 0) + 1}`, price: cat.price || '', until: '' }]
            onChange(index, { target: { name: 'price_phases', value: next } })
          }}
          style={{ marginLeft:'auto', background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.12)', color:'var(--gray-light)', fontSize:'11px', padding:'5px 10px', borderRadius:'6px', cursor:'pointer' }}
        >
          + Add Price Phase
        </button>
      </div>
      {Array.isArray(cat.price_phases) && cat.price_phases.length > 0 && (
        <div style={{ marginTop:'10px', display:'grid', gap:'8px' }}>
          {cat.price_phases.map((ph, pi) => (
            <div className="compact-fields" key={pi} style={{ display:'grid', gridTemplateColumns:'1fr 110px 1fr auto', gap:'8px', alignItems:'center' }}>
              <input className="input" placeholder="Phase label" value={ph.label || ''} onChange={e => {
                const next = cat.price_phases.map((x, xi) => xi === pi ? { ...x, label: e.target.value } : x)
                onChange(index, { target: { name: 'price_phases', value: next } })
              }} style={{ padding:'6px 10px', fontSize:'12px' }} />
              <input className="input" type="number" min="0" placeholder="PKR" value={ph.price ?? ''} onChange={e => {
                const next = cat.price_phases.map((x, xi) => xi === pi ? { ...x, price: Number(e.target.value) } : x)
                onChange(index, { target: { name: 'price_phases', value: next } })
              }} style={{ padding:'6px 10px', fontSize:'12px' }} />
              <input className="input" type="datetime-local" value={ph.until || ''} onChange={e => {
                const next = cat.price_phases.map((x, xi) => xi === pi ? { ...x, until: e.target.value } : x)
                onChange(index, { target: { name: 'price_phases', value: next } })
              }} style={{ padding:'6px 10px', fontSize:'12px' }} />
              <button type="button" onClick={() => {
                const next = cat.price_phases.filter((_, xi) => xi !== pi)
                onChange(index, { target: { name: 'price_phases', value: next } })
              }} style={{ background:'transparent', border:'1px solid rgba(239,68,68,0.35)', color:'#f87171', borderRadius:'6px', padding:'6px 9px', cursor:'pointer', fontSize:'11px' }}>✕</button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const catLabelStyle = {
  display:'block', color:'var(--gray-mid)', fontSize:'10px',
  fontWeight:'600', letterSpacing:'1px', textTransform:'uppercase', marginBottom:'6px',
}
