// admin/src/pages/Purchases.jsx
import { useEffect, useState } from 'react'
import { getPurchases, getAdminEvents, createManualSale, verifyWhatsappPurchase, deletePendingPurchase, exportPurchasesCSV, voidETicket, resendTicketEmail, downloadSeparatePurchasePdfs } from '../lib/api'

export default function Purchases() {
  const [purchases, setPurchases] = useState([])
  const [events,    setEvents]    = useState([])
  const [loading,   setLoading]   = useState(true)
  const [error,     setError]     = useState(null)
  const [eventId,   setEventId]   = useState('')
  const [search,    setSearch]    = useState('')
  const [expanded,  setExpanded]  = useState(null)
  const [statusFilter, setStatusFilter] = useState('all') // all | whatsapp | completed
  const [verifyingId,  setVerifyingId]  = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deletingId,   setDeletingId]   = useState(null)
  const [voidingTicketId, setVoidingTicketId] = useState(null)
  const [resendingId,  setResendingId]  = useState(null)
  const [resendOk,     setResendOk]     = useState(null) // purchaseId that was just resent
  const [downloadingZipId, setDownloadingZipId] = useState(null)
  const [dateFrom,     setDateFrom]     = useState('')
  const [dateTo,       setDateTo]       = useState('')

  // ── Manual-sale modal state ──
  const [showModal,   setShowModal]   = useState(false)
  const [submitting,  setSubmitting]  = useState(false)
  const [modalError,  setModalError]  = useState(null)
  const [form, setForm] = useState({
    eventId: '', categoryId: '', quantity: 1,
    buyerName: '', buyerEmail: '', buyerPhone: '',
    sendEmail: true, downloadSeparatePdfs: false,
  })

  const selectedEvent      = events.find(ev => ev.id === form.eventId)
  const availableCategories = selectedEvent?.seat_categories || []

  useEffect(() => {
    getAdminEvents()
      .then(setEvents)
      .catch(console.error)
  }, [])

  useEffect(() => {
    fetchPurchases()
  }, [eventId])

  async function fetchPurchases() {
    setLoading(true)
    setError(null)
    try {
      const data = await getPurchases(eventId || null)
      setPurchases(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

 const filtered = purchases.filter(p => {
    if (p.added_by === 'onspot_physical' || p.status === 'event_pass') return false
    if (statusFilter === 'whatsapp'  && p.status !== 'whatsapp_pending') return false
    if (statusFilter === 'completed' && p.status !== 'completed')        return false
    // Date range filter
    if (dateFrom) {
      const from = new Date(dateFrom)
      from.setHours(0, 0, 0, 0)
      if (new Date(p.created_at) < from) return false
    }
    if (dateTo) {
      const to = new Date(dateTo)
      to.setHours(23, 59, 59, 999)
      if (new Date(p.created_at) > to) return false
    }
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      p.buyer_name?.toLowerCase().includes(q)  ||
      p.buyer_email?.toLowerCase().includes(q) ||
      p.buyer_phone?.toLowerCase().includes(q) ||
      p.tickets?.some(t => t.seat_number?.toLowerCase().includes(q))
    )
  })

  async function handleResend(id) {
    setResendingId(id)
    try {
      await resendTicketEmail(id)
      setResendOk(id)
      setTimeout(() => setResendOk(null), 3000)
    } catch (err) {
      alert(`Failed to resend: ${err.message}`)
    } finally {
      setResendingId(null)
    }
  }

  const totalRevenue = filtered
    .filter(p => p.status === 'completed')
    .reduce((s, p) => s + Number(p.total_amount), 0)

  const totalTickets = filtered.reduce(
    (s, p) => s + (p.tickets?.length || 0), 0
  )

  async function handleDownloadSeparatePdfs(id, label) {
    setDownloadingZipId(id)
    try {
      const { blobUrl, filename } = await downloadSeparatePurchasePdfs(id, label)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000)
    } catch (err) {
      alert(`Failed to download separate PDFs: ${err.message}`)
    } finally {
      setDownloadingZipId(null)
    }
  }

  async function handleManualSale(e) {
    e.preventDefault()
    setModalError(null)
    setSubmitting(true)
    try {
      const wantSeparateZip = form.downloadSeparatePdfs
      const buyerLabel = form.buyerName
      const created = await createManualSale({
        eventId:    form.eventId,
        categoryId: form.categoryId,
        quantity:   Number(form.quantity),
        buyerName:  form.buyerName,
        buyerEmail: form.buyerEmail,
        buyerPhone: form.buyerPhone,
        sendEmail:  form.sendEmail,
      })
      setShowModal(false)
      setForm({
        eventId: '', categoryId: '', quantity: 1,
        buyerName: '', buyerEmail: '', buyerPhone: '',
        sendEmail: true, downloadSeparatePdfs: false,
      })
      await fetchPurchases()
      if (wantSeparateZip && created?.id) {
        await handleDownloadSeparatePdfs(created.id, buyerLabel)
      }
    } catch (err) {
      setModalError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleVerify(id) {
    setVerifyingId(id)
    try {
      await verifyWhatsappPurchase(id)
      await fetchPurchases()
    } catch (err) {
      alert(`Failed to verify: ${err.message}`)
    } finally {
      setVerifyingId(null)
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return

    setDeletingId(deleteTarget.id)
    try {
      await deletePendingPurchase(deleteTarget.id)
      setExpanded(prev => prev === deleteTarget.id ? null : prev)
      setDeleteTarget(null)
      await fetchPurchases()
    } catch (err) {
      alert(`Failed to delete: ${err.message}`)
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div style={{ padding: '36px 40px', maxWidth: '1400px' }}>

      {/* ── Page header ── */}
      <div style={{ marginBottom: '32px' }}>
        <p style={{
          color: 'var(--gray-mid)', fontSize: '11px', fontWeight: '600',
          letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px',
        }}>
          Buyers
        </p>
        <h1 style={{
          fontFamily: 'var(--font-display)', fontSize: '40px',
          letterSpacing: '3px', color: 'var(--white)', lineHeight: '1',
        }}>
          PURCHASES
        </h1>
      </div>

      {/* ── Summary strip ── */}
      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
        gap: '16px', marginBottom: '28px',
      }}>
        {[
          { label: 'Total Orders',   value: filtered.length,                              icon: '🧾' },
          { label: 'Tickets Issued', value: totalTickets,                                 icon: '🎟️' },
          { label: 'Revenue',        value: `PKR ${totalRevenue.toLocaleString()}`,       icon: '💰', gold: true },
        ].map((s, i) => (
          <div key={i} style={{
            background: 'var(--black-2)',
            border: s.gold ? '1px solid rgba(245,158,11,0.3)' : '1px solid rgba(255,255,255,0.06)',
            borderRadius: '10px', padding: '18px 22px',
            display: 'flex', alignItems: 'center', gap: '14px',
          }}>
            <span style={{ fontSize: '24px' }}>{s.icon}</span>
            <div>
              <p style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1px', textTransform: 'uppercase' }}>
                {s.label}
              </p>
              <p style={{
                fontFamily: 'var(--font-display)', fontSize: '24px',
                letterSpacing: '1px', color: s.gold ? 'var(--gold)' : 'var(--white)',
              }}>
                {s.value}
              </p>
            </div>
          </div>
        ))}
      </div>

      {/* ── Status filter tabs ── */}
      <div style={{ display: 'flex', gap: '6px', marginBottom: '12px', flexWrap: 'wrap' }}>
        {[
          { key: 'all',       label: 'All'             },
          { key: 'whatsapp',  label: 'WhatsApp Pending' },
          { key: 'completed', label: 'Completed'        },
        ].map(f => (
          <button
            key={f.key}
            onClick={() => setStatusFilter(f.key)}
            style={{
              background:   statusFilter === f.key ? 'var(--gold)' : 'transparent',
              color:        statusFilter === f.key ? '#000' : 'var(--gray-light)',
              border:       statusFilter === f.key ? '1px solid var(--gold)' : '1px solid rgba(255,255,255,0.1)',
              borderRadius: '20px',
              fontSize:     '13px',
              fontWeight:   statusFilter === f.key ? '700' : '400',
              padding:      '6px 14px',
              cursor:       'pointer',
            }}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* ── Date range filter ── */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ color: 'var(--gray-mid)', fontSize: '11px', fontWeight: '700', letterSpacing: '1px', textTransform: 'uppercase' }}>Date:</span>
        <input
          type="date"
          className="input"
          value={dateFrom}
          onChange={e => setDateFrom(e.target.value)}
          style={{ width: 'auto', padding: '6px 10px', fontSize: '12px', cursor: 'pointer' }}
          title="From date"
        />
        <span style={{ color: 'var(--gray-mid)', fontSize: '12px' }}>→</span>
        <input
          type="date"
          className="input"
          value={dateTo}
          onChange={e => setDateTo(e.target.value)}
          style={{ width: 'auto', padding: '6px 10px', fontSize: '12px', cursor: 'pointer' }}
          title="To date"
        />
        {/* Shortcut buttons */}
        {[
          { label: 'This Week', onClick: () => {
            const now = new Date()
            const mon = new Date(now); mon.setDate(now.getDate() - now.getDay() + 1); mon.setHours(0,0,0,0)
            setDateFrom(mon.toISOString().slice(0,10))
            setDateTo(now.toISOString().slice(0,10))
          }},
          { label: 'This Month', onClick: () => {
            const now = new Date()
            setDateFrom(`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-01`)
            setDateTo(now.toISOString().slice(0,10))
          }},
          { label: 'Clear', onClick: () => { setDateFrom(''); setDateTo('') }},
        ].map(s => (
          <button
            key={s.label}
            onClick={s.onClick}
            style={{
              background: 'transparent', border: '1px solid rgba(255,255,255,0.1)',
              color: 'var(--gray-light)', fontSize: '11px', padding: '5px 10px',
              borderRadius: '14px', cursor: 'pointer',
            }}
          >
            {s.label}
          </button>
        ))}
        {(dateFrom || dateTo) && (
          <span style={{ color: 'var(--gold)', fontSize: '11px', fontWeight: '600' }}>
            {filtered.length} result{filtered.length !== 1 ? 's' : ''}
          </span>
        )}
      </div>

      {/* ── Filters ── */}
      <div style={{
        display: 'flex', gap: '12px', marginBottom: '20px', flexWrap: 'wrap', alignItems: 'center',
      }}>
        {/* Event filter */}
        <select
          value={eventId}
          onChange={e => setEventId(e.target.value)}
          className="input"
          style={{ width: 'auto', minWidth: '220px', cursor: 'pointer' }}
        >
          <option value="">All Events</option>
          {events.map(ev => (
            <option key={ev.id} value={ev.id}>{ev.name}</option>
          ))}
        </select>

        {/* Search */}
        <div style={{ position: 'relative', flex: 1, minWidth: '200px', maxWidth: '340px' }}>
          <span style={{
            position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)',
            color: 'var(--gray-mid)', fontSize: '14px', pointerEvents: 'none',
          }}>
            🔍
          </span>
          <input
            className="input"
            placeholder="Search name, email, phone, seat…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ paddingLeft: '36px' }}
          />
        </div>

        {/* Add Sale */}
        <button
          onClick={() => { setModalError(null); setShowModal(true) }}
          style={{
            marginLeft: 'auto',
            background: 'var(--gold)', border: 'none',
            color: '#000', fontSize: '12px', fontWeight: '700',
            padding: '8px 16px', borderRadius: '20px', cursor: 'pointer',
            letterSpacing: '0.5px', display: 'flex', alignItems: 'center', gap: '6px',
            transition: 'opacity 0.15s',
          }}
          onMouseEnter={e => e.currentTarget.style.opacity = '0.85'}
          onMouseLeave={e => e.currentTarget.style.opacity = '1'}
        >
          + Add Sale
        </button>

        {/* Export CSV */}
        <button
          onClick={() => exportPurchasesCSV(filtered)}
          disabled={filtered.length === 0}
          style={{
            background: 'transparent', border: '1px solid rgba(255,255,255,0.08)',
            color: 'var(--gray-light)', fontSize: '12px', padding: '8px 14px',
            borderRadius: '20px', cursor: filtered.length === 0 ? 'default' : 'pointer',
            transition: 'all 0.15s', display: 'flex', alignItems: 'center', gap: '6px',
            opacity: filtered.length === 0 ? 0.4 : 1,
          }}
          onMouseEnter={e => { if (filtered.length > 0) { e.currentTarget.style.borderColor = 'rgba(245,158,11,0.3)'; e.currentTarget.style.color = 'var(--gold)' } }}
          onMouseLeave={e => { e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'; e.currentTarget.style.color = 'var(--gray-light)' }}
          title={`Export ${filtered.length} rows to CSV`}
        >
          ⬇ Export CSV
        </button>

        {/* Refresh */}
        <button
          onClick={fetchPurchases}
          style={{
            background: 'transparent', border: '1px solid rgba(255,255,255,0.08)',
            color: 'var(--gray-mid)', fontSize: '12px', padding: '8px 14px',
            borderRadius: '20px', cursor: 'pointer', transition: 'all 0.15s',
            display: 'flex', alignItems: 'center', gap: '6px',
          }}
          onMouseEnter={e => { e.currentTarget.style.borderColor = 'rgba(245,158,11,0.3)'; e.currentTarget.style.color = 'var(--gold)' }}
          onMouseLeave={e => { e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'; e.currentTarget.style.color = 'var(--gray-mid)' }}
        >
          ↻ Refresh
        </button>
      </div>

      {/* ── Error ── */}
      {error && (
        <div style={{
          background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
          borderRadius: '8px', padding: '14px 18px', color: '#f87171',
          fontSize: '13px', marginBottom: '20px',
        }}>
          ⚠️ {error}
        </div>
      )}

      {/* ── Table card ── */}
      <div style={{
        background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.06)',
        borderRadius: '12px', overflow: 'hidden',
      }}>
        {/* Card header */}
        <div style={{
          padding: '14px 24px', borderBottom: '1px solid rgba(255,255,255,0.06)',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}>
          <p style={{
            fontFamily: 'var(--font-display)', fontSize: '16px',
            letterSpacing: '2px', color: 'var(--white)',
          }}>
            ALL PURCHASES
          </p>
          <span style={{ color: 'var(--gray-mid)', fontSize: '12px' }}>
            {filtered.length} order{filtered.length !== 1 ? 's' : ''}
          </span>
        </div>

        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '60px 0' }}>
            <div className="spinner" />
          </div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: '80px 0', textAlign: 'center', color: 'var(--gray-mid)' }}>
            <p style={{ fontSize: '40px', marginBottom: '12px' }}>🧾</p>
            <p style={{ fontSize: '15px', color: 'var(--white)', marginBottom: '6px' }}>No purchases found</p>
            <p style={{ fontSize: '12px' }}>Try adjusting your filters</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Buyer</th>
                  <th>Event</th>
                  <th>Date</th>
                  <th>Tickets</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(p => (
                  <PurchaseRow
                    key={p.id}
                    purchase={p}
                    expanded={expanded === p.id}
                    onToggle={() => setExpanded(prev => prev === p.id ? null : p.id)}
                    displayAmount={getDisplayAmount(p)}
                    onVerify={() => handleVerify(p.id)}
                    verifying={verifyingId === p.id}
                    onDelete={() => setDeleteTarget(p)}
                    deleting={deletingId === p.id}
                    onResend={() => handleResend(p.id)}
                    resending={resendingId === p.id}
                    resendOk={resendOk === p.id}
                    onDownloadSeparatePdfs={() => handleDownloadSeparatePdfs(p.id, p.buyer_name)}
                    downloadingZip={downloadingZipId === p.id}
                    onVoidTicket={async (ticketId, seatNumber) => {
                      if (!window.confirm(`Void ticket ${seatNumber}? The holder will not be able to enter. This cannot be undone.`)) return
                      setVoidingTicketId(ticketId)
                      try {
                        await voidETicket(ticketId)
                        await fetchPurchases()
                      } catch (err) {
                        alert(`Failed to void ticket: ${err.message}`)
                      } finally {
                        setVoidingTicketId(null)
                      }
                    }}
                    voidingTicketId={voidingTicketId}
                  />
                ))}

              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Permanent deletion confirmation — eligible pending orders only ── */}
      {deleteTarget && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 10000,
          background: 'rgba(0,0,0,0.76)', backdropFilter: 'blur(4px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: '20px',
        }}>
          <div style={{
            background: 'var(--black-2)', border: '1px solid rgba(239,68,68,0.38)',
            borderRadius: '16px', width: '100%', maxWidth: '460px', padding: '30px',
            boxShadow: '0 20px 70px rgba(0,0,0,0.5)',
          }}>
            <p style={{ color: '#f87171', fontSize: '10px', fontWeight: '700', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px' }}>
              Irreversible action
            </p>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '25px', letterSpacing: '2px', color: 'var(--white)', marginBottom: '14px' }}>
              DELETE PURCHASE
            </h2>
            <p style={{ color: 'var(--gray-light)', fontSize: '13px', lineHeight: '1.65', marginBottom: '14px' }}>
              Permanently delete the order for <strong style={{ color: 'var(--white)' }}>{deleteTarget.buyer_name}</strong>?
            </p>
            <div style={{
              background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.22)',
              borderRadius: '8px', padding: '11px 13px', color: '#fca5a5', fontSize: '12px', lineHeight: '1.55',
              marginBottom: '22px',
            }}>
              This cannot be undone. The purchase record and all its unscanned tickets will be permanently deleted. Revenue totals will update automatically. <strong>Tickets already scanned at the gate cannot be deleted.</strong>
            </div>
            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={Boolean(deletingId)}
                style={{
                  flex: 1, background: 'transparent', border: '1px solid rgba(255,255,255,0.1)',
                  color: 'var(--gray-light)', fontSize: '13px', padding: '11px', borderRadius: '8px',
                  cursor: deletingId ? 'not-allowed' : 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={Boolean(deletingId)}
                style={{
                  flex: 1.35, background: deletingId ? 'rgba(239,68,68,0.45)' : '#ef4444', border: 'none',
                  color: '#ffffff', fontSize: '13px', fontWeight: '700', padding: '11px', borderRadius: '8px',
                  cursor: deletingId ? 'not-allowed' : 'pointer', letterSpacing: '0.3px',
                }}
              >
                {deletingId ? 'Deleting…' : 'Delete permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Add Sale Modal ── */}
      {showModal && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: '20px',
        }}>
          <div style={{
            background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: '16px', width: '100%', maxWidth: '480px',
            padding: '32px', position: 'relative',
          }}>
            {/* Close */}
            <button
              onClick={() => setShowModal(false)}
              style={{
                position: 'absolute', top: '16px', right: '16px',
                background: 'transparent', border: 'none',
                color: 'var(--gray-mid)', fontSize: '18px', cursor: 'pointer',
              }}
            >✕</button>

            {/* Header */}
            <p style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '4px' }}>
              Complimentary
            </p>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '26px', letterSpacing: '2px', color: 'var(--white)', marginBottom: '24px' }}>
              ADD SALE
            </h2>

            <form onSubmit={handleManualSale} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>

              {/* Event */}
              <div>
                <label style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1px', textTransform: 'uppercase', display: 'block', marginBottom: '6px' }}>Event *</label>
                <select
                  className="input"
                  value={form.eventId}
                  onChange={e => setForm(f => ({ ...f, eventId: e.target.value, categoryId: '' }))}
                  required
                  style={{ width: '100%', cursor: 'pointer' }}
                >
                  <option value="">Select event…</option>
                  {events.map(ev => (
                    <option key={ev.id} value={ev.id}>{ev.name}</option>
                  ))}
                </select>
              </div>

              {/* Category */}
              <div>
                <label style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1px', textTransform: 'uppercase', display: 'block', marginBottom: '6px' }}>Ticket Category *</label>
                <select
                  className="input"
                  value={form.categoryId}
                  onChange={e => setForm(f => ({ ...f, categoryId: e.target.value }))}
                  required
                  disabled={!form.eventId}
                  style={{ width: '100%', cursor: form.eventId ? 'pointer' : 'not-allowed', opacity: form.eventId ? 1 : 0.5 }}
                >
                  <option value="">Select category…</option>
                  {availableCategories.map(cat => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name} ({cat.total_seats - cat.sold_seats} left)
                    </option>
                  ))}
                </select>
              </div>

              {/* Quantity */}
              <div>
                <label style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1px', textTransform: 'uppercase', display: 'block', marginBottom: '6px' }}>Quantity * (up to 1000)</label>
                <input
                  className="input"
                  type="number" min="1" max="1000"
                  value={form.quantity}
                  onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>

              {/* Divider */}
              <div style={{ height: '1px', background: 'rgba(255,255,255,0.06)', margin: '4px 0' }} />

              {/* Buyer name */}
              <div>
                <label style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1px', textTransform: 'uppercase', display: 'block', marginBottom: '6px' }}>Full Name *</label>
                <input
                  className="input"
                  placeholder="e.g. Ahmed Khan"
                  value={form.buyerName}
                  onChange={e => setForm(f => ({ ...f, buyerName: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>

              {/* Buyer email */}
              <div>
                <label style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1px', textTransform: 'uppercase', display: 'block', marginBottom: '6px' }}>
                  Email {form.sendEmail ? '*' : '(optional)'}
                </label>
                <input
                  className="input"
                  type="email"
                  placeholder="e.g. ahmed@email.com"
                  value={form.buyerEmail}
                  onChange={e => setForm(f => ({ ...f, buyerEmail: e.target.value }))}
                  required={form.sendEmail}
                  style={{ width: '100%' }}
                />
              </div>

              {/* Delivery & Separate PDF options */}
              <div style={{
                background: 'var(--black-3)', border: '1px solid rgba(255,255,255,0.08)',
                borderRadius: '10px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px',
              }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', fontSize: '13px', color: 'var(--white)' }}>
                  <input
                    type="checkbox"
                    checked={form.downloadSeparatePdfs}
                    onChange={e => setForm(f => ({ ...f, downloadSeparatePdfs: e.target.checked }))}
                    style={{ accentColor: 'var(--gold)', width: '16px', height: '16px', cursor: 'pointer' }}
                  />
                  <span>
                    <strong style={{ color: 'var(--gold)' }}>Download Separate PDFs (.zip)</strong>
                    <span style={{ display: 'block', color: 'var(--gray-mid)', fontSize: '11px' }}>
                      Generates 1 individual PDF file per ticket inside a ZIP (great for 500 PR/own tickets)
                    </span>
                  </span>
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', fontSize: '13px', color: 'var(--white)' }}>
                  <input
                    type="checkbox"
                    checked={form.sendEmail}
                    onChange={e => setForm(f => ({ ...f, sendEmail: e.target.checked }))}
                    style={{ accentColor: 'var(--gold)', width: '16px', height: '16px', cursor: 'pointer' }}
                  />
                  <span>
                    Send confirmation email with combined PDF
                    <span style={{ display: 'block', color: 'var(--gray-mid)', fontSize: '11px' }}>
                      Uncheck if you only want to download separate PDFs without emailing
                    </span>
                  </span>
                </label>
              </div>

              {/* Buyer phone */}
              <div>
                <label style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1px', textTransform: 'uppercase', display: 'block', marginBottom: '6px' }}>Phone (optional)</label>
                <input
                  className="input"
                  placeholder="e.g. 0300-1234567"
                  value={form.buyerPhone}
                  onChange={e => setForm(f => ({ ...f, buyerPhone: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>

              {/* Error */}
              {modalError && (
                <div style={{
                  background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
                  borderRadius: '8px', padding: '10px 14px', color: '#f87171', fontSize: '13px',
                }}>
                  ⚠️ {modalError}
                </div>
              )}

              {/* Note */}
              <p style={{ color: 'var(--gray-dark)', fontSize: '11px', lineHeight: '1.5' }}>
                Tickets will be issued immediately and a confirmation email with PDFs will be sent to the buyer. No payment required.
              </p>

              {/* Actions */}
              <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  style={{
                    flex: 1, background: 'transparent',
                    border: '1px solid rgba(255,255,255,0.08)',
                    color: 'var(--gray-mid)', fontSize: '13px', padding: '11px',
                    borderRadius: '8px', cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  style={{
                    flex: 2, background: submitting ? 'rgba(245,158,11,0.5)' : 'var(--gold)',
                    border: 'none', color: '#000', fontSize: '13px', fontWeight: '700',
                    padding: '11px', borderRadius: '8px', cursor: submitting ? 'not-allowed' : 'pointer',
                    letterSpacing: '0.5px',
                  }}
                >
                  {submitting ? 'Creating…' : 'Create & Send Tickets'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  )
}

function getDisplayAmount(p) {
  if (p.added_by === 'admin2') {
    const tickets = p.tickets || []
    const price = tickets[0]?.seat_categories?.price || 0
    return price * tickets.length
  }
  return Number(p.total_amount)
}

function PurchaseRow({ purchase: p, expanded, onToggle, displayAmount, onVerify, verifying, onDelete, deleting, onResend, resending, resendOk, onDownloadSeparatePdfs, downloadingZip, onVoidTicket, voidingTicketId }) {
    const tickets = p.tickets || []
  const scanned = tickets.filter(t => t.scanned).length
  const voided  = tickets.filter(t => t.voided).length
  // Allow delete on ALL statuses — server will guard against deleting scanned-at-gate tickets
  const canDelete = !tickets.some(t => t.scanned)

  const formattedDate = new Date(p.created_at).toLocaleDateString('en-PK', {
    day: 'numeric', month: 'short', year: 'numeric',
  })
  const formattedTime = new Date(p.created_at).toLocaleTimeString('en-PK', {
    hour: '2-digit', minute: '2-digit',
  })

  // WhatsApp quick-reply number (strip non-digits, add country code if needed)
  const rawPhone = (p.buyer_phone || '').replace(/\D/g, '')
  const waPhone  = rawPhone.startsWith('92') ? rawPhone : rawPhone.startsWith('0') ? `92${rawPhone.slice(1)}` : rawPhone ? `92${rawPhone}` : null

  return (
    <>
      <tr style={{ cursor: 'pointer' }} onClick={onToggle}>
        {/* Buyer */}
        <td style={{ minWidth: '200px' }}>
          <p style={{ color: 'var(--white)', fontSize: '14px', fontWeight: '500' }}>
            {p.buyer_name}
          </p>
          <p style={{ color: 'var(--gray-mid)', fontSize: '12px', marginTop: '2px' }}>
            {p.buyer_email}
          </p>
          {p.buyer_phone && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', marginTop: '2px' }}>
              <span style={{ color: 'var(--gray-dark)', fontSize: '11px' }}>{p.buyer_phone}</span>
              {waPhone && (
                <a
                  href={`https://wa.me/${waPhone}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={e => e.stopPropagation()}
                  title="Open WhatsApp chat with buyer"
                  style={{
                    display: 'inline-flex', alignItems: 'center',
                    background: 'rgba(37,211,102,0.12)', border: '1px solid rgba(37,211,102,0.3)',
                    color: '#25D366', fontSize: '9px', fontWeight: '700',
                    padding: '2px 6px', borderRadius: '10px', textDecoration: 'none',
                    letterSpacing: '0.3px',
                  }}
                >
                  WA ↗
                </a>
              )}
            </div>
          )}
        </td>

        {/* Event */}
        <td style={{ minWidth: '160px' }}>
          <p style={{ color: 'var(--gray-light)', fontSize: '13px' }}>
            {p.events?.name || '—'}
          </p>
        </td>

        {/* Date */}
        <td style={{ minWidth: '120px', whiteSpace: 'nowrap' }}>
          <p style={{ color: 'var(--white)', fontSize: '13px' }}>{formattedDate}</p>
          <p style={{ color: 'var(--gray-mid)', fontSize: '11px' }}>{formattedTime}</p>
        </td>

        {/* Tickets */}
        <td style={{ minWidth: '100px' }}>
          <p style={{ color: 'var(--white)', fontSize: '13px' }}>
            {tickets.length} ticket{tickets.length !== 1 ? 's' : ''}
          </p>
          {tickets.length > 0 && (
            <p style={{ color: scanned > 0 ? '#4ade80' : 'var(--gray-dark)', fontSize: '11px', marginTop: '2px' }}>
              {scanned}/{tickets.length} scanned
            </p>
          )}
        </td>

        {/* Amount */}
        <td style={{ minWidth: '120px', whiteSpace: 'nowrap' }}>
          <p style={{
            fontFamily: 'var(--font-display)', fontSize: '16px',
            letterSpacing: '1px', color: 'var(--gold)',
          }}>
            PKR {displayAmount.toLocaleString()}
          </p>
        </td>
{/* Status */}
        <td style={{ minWidth: '160px' }}>
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: '5px',
            background: p.status === 'completed' ? 'rgba(34,197,94,0.1)' : p.status === 'whatsapp_pending' ? 'rgba(37,211,102,0.1)' : 'rgba(245,158,11,0.1)',
            border: p.status === 'completed' ? '1px solid rgba(34,197,94,0.3)' : p.status === 'whatsapp_pending' ? '1px solid rgba(37,211,102,0.35)' : '1px solid rgba(245,158,11,0.3)',
            color: p.status === 'completed' ? '#4ade80' : p.status === 'whatsapp_pending' ? '#25D366' : 'var(--gold)',
            fontSize: '10px', fontWeight: '700', letterSpacing: '0.5px',
            padding: '4px 10px', borderRadius: '20px',
          }}>
            <span style={{
              width: '5px', height: '5px', borderRadius: '50%',
              background: p.status === 'completed' ? '#4ade80' : p.status === 'whatsapp_pending' ? '#25D366' : 'var(--gold)',
            }} />
            {p.status === 'whatsapp_pending' ? 'WHATSAPP PENDING' : (p.status?.toUpperCase() || 'UNKNOWN')}
          </span>

          {p.status === 'whatsapp_pending' && (
            <button
              onClick={e => { e.stopPropagation(); onVerify() }}
              disabled={verifying}
              style={{
                display: 'block', marginTop: '6px',
                background: verifying ? 'rgba(37,211,102,0.4)' : '#25D366',
                border: 'none', color: '#000', fontSize: '11px', fontWeight: '700',
                padding: '5px 12px', borderRadius: '14px',
                cursor: verifying ? 'not-allowed' : 'pointer',
              }}
            >
              {verifying ? 'Verifying…' : '✓ Verify Payment'}
            </button>
          )}

          {p.status === 'completed' && (
            <button
              onClick={e => { e.stopPropagation(); onResend() }}
              disabled={resending}
              title="Resend ticket email to buyer"
              style={{
                display: 'block', marginTop: '6px',
                background: resendOk ? 'rgba(34,197,94,0.2)' : 'transparent',
                border: `1px solid ${resendOk ? 'rgba(34,197,94,0.5)' : 'rgba(255,255,255,0.15)'}`,
                color: resendOk ? '#4ade80' : 'var(--gray-light)',
                fontSize: '10px', fontWeight: '600',
                padding: '4px 10px', borderRadius: '14px',
                cursor: resending ? 'not-allowed' : 'pointer',
                transition: 'all 0.2s',
              }}
            >
              {resending ? '📧 Sending…' : resendOk ? '✓ Sent!' : '📧 Resend Tickets'}
            </button>
          )}

          {p.status === 'completed' && tickets.length > 0 && (
            <button
              onClick={e => { e.stopPropagation(); onDownloadSeparatePdfs() }}
              disabled={downloadingZip}
              title="Download each ticket as a separate PDF inside a ZIP file"
              style={{
                display: 'block', marginTop: '5px',
                background: 'rgba(245,158,11,0.1)',
                border: '1px solid rgba(245,158,11,0.35)',
                color: 'var(--gold)',
                fontSize: '10px', fontWeight: '600',
                padding: '4px 10px', borderRadius: '14px',
                cursor: downloadingZip ? 'not-allowed' : 'pointer',
                transition: 'all 0.2s',
              }}
            >
              {downloadingZip ? '⏳ Zipping PDFs…' : '📥 Separate PDFs (ZIP)'}
            </button>
          )}

          {p.status === 'completed' && waPhone && (
            <a
              href={`https://wa.me/${waPhone}?text=${encodeURIComponent(`Hi ${p.buyer_name}, your tickets are confirmed! ✓ Order Ref: ${p.id.slice(-8).toUpperCase()}`)}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={e => e.stopPropagation()}
              style={{
                display: 'block', marginTop: '5px',
                background: 'rgba(37,211,102,0.1)', border: '1px solid rgba(37,211,102,0.3)',
                color: '#25D366', fontSize: '10px', fontWeight: '600',
                padding: '4px 10px', borderRadius: '14px', textDecoration: 'none',
                textAlign: 'center',
              }}
            >
              📲 Message Buyer
            </a>
          )}
        </td>

        {/* Row actions */}
        <td style={{ minWidth: '40px', textAlign: 'center' }}>
          {canDelete && (
            <button
              type="button"
              onClick={e => { e.stopPropagation(); onDelete() }}
              disabled={deleting}
              title="Delete unverified pending purchase"
              style={{
                background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.28)',
                color: '#f87171', fontSize: '11px', fontWeight: '700', padding: '5px 9px',
                borderRadius: '14px', cursor: deleting ? 'not-allowed' : 'pointer', marginRight: '9px',
              }}
            >
              {deleting ? 'Deleting…' : 'Delete'}
            </button>
          )}
          <span style={{
            color: 'var(--gray-mid)', fontSize: '14px',
            transition: 'transform 0.2s',
            display: 'inline-block',
            transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)',
          }}>
            ▾
          </span>
        </td>
      </tr>

      {/* ── Expanded ticket rows ── */}
      {expanded && tickets.length > 0 && (
        <tr>
          <td colSpan={7} style={{ padding: '0', background: 'var(--black-3)' }}>
            <div style={{ padding: '16px 24px' }}>
              <p style={{
                color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600',
                letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '10px',
              }}>
                Tickets in this order
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                {tickets.map((t, i) => {
                  const isVoiding = voidingTicketId === t.id
                  const borderCol = t.voided
                    ? 'rgba(239,68,68,0.3)'
                    : t.scanned
                      ? 'rgba(34,197,94,0.25)'
                      : 'rgba(245,158,11,0.2)'

                  return (
                    <div key={i} style={{
                      background: 'var(--black-2)',
                      border: `1px solid ${borderCol}`,
                      borderRadius: '8px', padding: '10px 16px',
                      minWidth: '180px',
                    }}>
                      <p style={{
                        fontFamily: 'var(--font-display)', fontSize: '16px',
                        letterSpacing: '2px',
                        color: t.voided ? '#f87171' : t.scanned ? '#4ade80' : 'var(--gold)',
                      }}>
                        {t.seat_number}
                      </p>
                      <p style={{ color: 'var(--gray-mid)', fontSize: '11px', marginTop: '3px' }}>
                        {t.seat_categories?.name || 'General'}
                      </p>

                      {/* Status badge */}
                      {t.voided ? (
                        <p style={{
                          color: '#f87171', fontSize: '10px', fontWeight: '700',
                          letterSpacing: '0.5px', marginTop: '4px',
                        }}>
                          ✕ VOIDED
                        </p>
                      ) : t.scanned ? (
                        <p style={{
                          color: '#4ade80', fontSize: '10px', fontWeight: '700',
                          letterSpacing: '0.5px', marginTop: '4px',
                        }}>
                          ✓ SCANNED
                        </p>
                      ) : (
                        <>
                          <p style={{
                            color: 'var(--gray-dark)', fontSize: '10px', fontWeight: '700',
                            letterSpacing: '0.5px', marginTop: '4px',
                          }}>
                            ○ NOT YET SCANNED
                          </p>
                          {/* Void button — only for non-scanned, non-voided tickets */}
                          <button
                            onClick={e => { e.stopPropagation(); onVoidTicket(t.id, t.seat_number) }}
                            disabled={isVoiding}
                            style={{
                              marginTop: '8px',
                              background: 'rgba(239,68,68,0.12)',
                              border: '1px solid rgba(239,68,68,0.35)',
                              color: '#f87171', fontSize: '10px', fontWeight: '700',
                              padding: '4px 10px', borderRadius: '12px',
                              cursor: isVoiding ? 'not-allowed' : 'pointer',
                              opacity: isVoiding ? 0.6 : 1,
                              letterSpacing: '0.3px',
                            }}
                          >
                            {isVoiding ? 'Voiding…' : '✕ Void Ticket'}
                          </button>
                        </>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </td>
        </tr>
      )}


      {expanded && tickets.length === 0 && (
        <tr>
          <td colSpan={7} style={{ padding: '14px 24px', background: 'var(--black-3)' }}>
            <p style={{ color: 'var(--gray-dark)', fontSize: '13px' }}>
              No tickets found for this purchase.
            </p>
          </td>
        </tr>
      )}
    </>
  )
}
