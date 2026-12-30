import { useEffect, useState } from 'react'
import {
  getStoredRole,
  getAdminEvents,
  getOnSpotBillings,
  createOnSpotBilling,
  deleteOnSpotBilling,
  downloadOnSpotInvoicePdf,
} from '../lib/api'

const PAYMENT_METHODS = ['cash', 'easypaisa', 'jazzcash', 'bank_transfer', 'card']

export default function OnSpotBilling() {
  const [events,   setEvents]   = useState([])
  const [invoices, setInvoices] = useState([])
  const [loading,  setLoading]  = useState(true)
  const [filterEventId, setFilterEventId] = useState('')
  const [search,   setSearch]   = useState('')

  // Form state
  const [eventId,       setEventId]       = useState('')
  const [categoryId,    setCategoryId]    = useState('')
  const [quantity,      setQuantity]      = useState(1)
  const [discount,      setDiscount]      = useState(0)
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const [deliveryType,  setDeliveryType]  = useState('physical') // 'physical' | 'eticket'
  const [buyerName,     setBuyerName]     = useState('')
  const [buyerPhone,    setBuyerPhone]    = useState('')
  const [buyerEmail,    setBuyerEmail]    = useState('')
  const [sendEmail,     setSendEmail]     = useState(true)

  const [submitting,    setSubmitting]    = useState(false)
  const [error,         setError]         = useState(null)
  const [successMsg,    setSuccessMsg]    = useState(null)
  const [downloadingId, setDownloadingId] = useState(null)
  const [deletingId,    setDeletingId]    = useState(null)

  useEffect(() => {
    getAdminEvents()
      .then(list => {
        setEvents(list || [])
        if (list?.length > 0) setEventId(list[0].id)
      })
      .catch(console.error)
  }, [])

  useEffect(() => {
    fetchInvoices()
  }, [filterEventId])

  async function fetchInvoices() {
    setLoading(true)
    try {
      const data = await getOnSpotBillings(filterEventId || null)
      setInvoices(data || [])
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  const selectedEvent = events.find(e => e.id === eventId)
  const categories    = selectedEvent?.seat_categories || []
  const selectedCat   = categories.find(c => c.id === categoryId)

  // Auto-select first category when event changes
  useEffect(() => {
    if (categories.length > 0 && !categories.some(c => c.id === categoryId)) {
      setCategoryId(categories[0].id)
    } else if (categories.length === 0) {
      setCategoryId('')
    }
  }, [eventId, events])

  const unitPrice   = Number(selectedCat?.price || 0)
  const qtyNum      = Math.max(1, Number(quantity || 1))
  const discountNum = Math.max(0, Number(discount || 0))
  const totalAmount = Math.max(0, unitPrice * qtyNum - discountNum)

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    setSuccessMsg(null)

    if (!eventId || !categoryId || !buyerName.trim()) {
      setError('Please select an event, ticket category, and enter customer name.')
      return
    }
    if (deliveryType === 'eticket' && !buyerEmail.trim()) {
      setError('Customer email is required when sending an E-Ticket.')
      return
    }

    setSubmitting(true)
    try {
      const res = await createOnSpotBilling({
        eventId,
        categoryId,
        quantity:     qtyNum,
        unitPrice,
        discount:     discountNum,
        totalAmount,
        paymentMethod,
        deliveryType,
        buyerName:    buyerName.trim(),
        buyerPhone:   buyerPhone.trim(),
        buyerEmail:   buyerEmail.trim(),
        sendEmail:    deliveryType === 'eticket' ? true : sendEmail,
      })

      setSuccessMsg(
        `Invoice ${res.invoiceNumber} saved! ` +
        (res.emailFailed ? 'Email failed. The sale is saved. Do not enter it again.' : deliveryType === 'eticket'
          ? `E-Ticket & Invoice emailed to ${buyerEmail}.`
          : res.emailSent
            ? `Physical ticket recorded & Invoice emailed to ${buyerEmail}.`
            : 'Physical ticket recorded in portal.')
      )

      setBuyerName('')
      setBuyerPhone('')
      setBuyerEmail('')
      setQuantity(1)
      setDiscount(0)
      await fetchInvoices()
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDownloadInvoice(purchase) {
    const [invPart] = (purchase.lemon_order_id || '').split('|')
    const invNum = invPart && invPart.startsWith('INV-')
      ? invPart
      : `INV-${purchase.id.slice(-6).toUpperCase()}`

    setDownloadingId(purchase.id)
    try {
      const { blobUrl, filename } = await downloadOnSpotInvoicePdf(purchase.id, invNum)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000)
    } catch (err) {
      alert(`Failed to download invoice: ${err.message}`)
    } finally {
      setDownloadingId(null)
    }
  }

  async function handleDeleteInvoice(purchase, invNum) {
    if (!window.confirm(`Delete invoice ${invNum} for ${purchase.buyer_name}? This cannot be undone.`)) return
    setDeletingId(purchase.id)
    try {
      await deleteOnSpotBilling(purchase.id)
      await fetchInvoices()
    } catch (err) {
      alert(`Failed to delete invoice: ${err.message}`)
    } finally {
      setDeletingId(null)
    }
  }

  const filtered = invoices.filter(inv => {
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      inv.buyer_name?.toLowerCase().includes(q) ||
      inv.buyer_email?.toLowerCase().includes(q) ||
      inv.buyer_phone?.toLowerCase().includes(q) ||
      inv.lemon_order_id?.toLowerCase().includes(q)
    )
  })

  const totalRevenue  = filtered.reduce((s, inv) => s + Number(inv.total_amount || 0), 0)
  const physicalCount = filtered.filter(inv => inv.added_by === 'onspot_physical').length
  const eticketCount  = filtered.filter(inv => inv.added_by === 'onspot_eticket').length

  return (
    <div style={{ padding: '36px 40px', maxWidth: '1400px' }}>
      {/* Header */}
      <div style={{ marginBottom: '28px' }}>
        <p style={{
          color: 'var(--gray-mid)', fontSize: '11px', fontWeight: '600',
          letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px',
        }}>
          Event Day Desk
        </p>
        <h1 style={{
          fontFamily: 'var(--font-display)', fontSize: '40px',
          letterSpacing: '3px', color: 'var(--white)', lineHeight: '1',
        }}>
          ON-SPOT BILLING
        </h1>
        <p style={{ color: 'var(--gray-mid)', fontSize: '13px', marginTop: '8px' }}>
          Record a physical ticket handover or issue an e-ticket. {getStoredRole()==='scanner' && 'Only invoices from this sign-in are visible. An admin can retrieve older invoices.'}
        </p>
      </div>

      {/* Stats Strip */}
      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
        gap: '16px', marginBottom: '28px',
      }}>
        {[
          { label: 'On-Spot Invoices', value: filtered.length,                        icon: '🧾' },
          { label: 'Physical Handed',  value: physicalCount,                          icon: '🎟️' },
          { label: 'E-Tickets Sent',   value: eticketCount,                           icon: '📧' },
          { label: 'On-Spot Revenue',  value: `PKR ${totalRevenue.toLocaleString()}`, icon: '💵', gold: true },
        ].map((s, i) => (
          <div key={i} style={{
            background: 'var(--black-2)',
            border: s.gold ? '1px solid rgba(245,158,11,0.3)' : '1px solid rgba(255,255,255,0.06)',
            borderRadius: '10px', padding: '16px 20px', display: 'flex', alignItems: 'center', gap: '12px',
          }}>
            <span style={{ fontSize: '22px' }}>{s.icon}</span>
            <div>
              <p style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1px', textTransform: 'uppercase' }}>
                {s.label}
              </p>
              <p style={{ fontFamily: 'var(--font-display)', fontSize: '22px', color: s.gold ? 'var(--gold)' : 'var(--white)' }}>
                {s.value}
              </p>
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(340px, 460px) 1fr', gap: '24px', alignItems: 'start' }}>

        {/* LEFT: Billing Form */}
        <form onSubmit={handleSubmit} style={{
          background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.06)',
          borderRadius: '14px', padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px',
        }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '18px', letterSpacing: '2px', color: 'var(--gold)' }}>
            NEW ON-SPOT SALE
          </h2>

          {error && (
            <div style={{
              background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)',
              color: '#f87171', borderRadius: '8px', padding: '10px 12px', fontSize: '12px',
            }}>
              ⚠️ {error}
            </div>
          )}

          {successMsg && (
            <div style={{
              background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.35)',
              color: '#4ade80', borderRadius: '8px', padding: '10px 12px', fontSize: '12px',
            }}>
              ✅ {successMsg}
            </div>
          )}

          {/* Event & Category */}
          <div>
            <label style={labelStyle}>Event *</label>
            <select className="input" value={eventId} onChange={e => setEventId(e.target.value)} required style={{ width: '100%' }}>
              <option value="">Select event…</option>
              {events.map(ev => <option key={ev.id} value={ev.id}>{ev.name}</option>)}
            </select>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Ticket Tier *</label>
              <select className="input" value={categoryId} onChange={e => setCategoryId(e.target.value)} required style={{ width: '100%' }}>
                <option value="">Select tier…</option>
                {categories.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} — PKR {Number(c.price).toLocaleString()} ({c.total_seats - c.sold_seats} left)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Quantity *</label>
              <input className="input" type="number" min="1" max="100" value={quantity} onChange={e => setQuantity(e.target.value)} required style={{ width: '100%' }} />
            </div>
          </div>

          {/* Discount & Payment Method */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Discount (PKR)</label>
              <input className="input" type="number" min="0" value={discount} onChange={e => setDiscount(e.target.value)} style={{ width: '100%' }} />
            </div>
            <div>
              <label style={labelStyle}>Payment Method</label>
              <select className="input" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} style={{ width: '100%' }}>
                {PAYMENT_METHODS.map(m => (
                  <option key={m} value={m}>{m.replace('_', ' ').toUpperCase()}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Customer Info */}
          <div style={{ height: '1px', background: 'rgba(255,255,255,0.06)' }} />

          <div>
            <label style={labelStyle}>Customer Name *</label>
            <input className="input" placeholder="e.g. Usman Tariq" value={buyerName} onChange={e => setBuyerName(e.target.value)} required style={{ width: '100%' }} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Phone</label>
              <input className="input" placeholder="0300-1234567" value={buyerPhone} onChange={e => setBuyerPhone(e.target.value)} style={{ width: '100%' }} />
            </div>
            <div>
              <label style={labelStyle}>
                Email {deliveryType === 'eticket' ? '*' : '(for invoice copy)'}
              </label>
              <input
                className="input"
                type="email"
                placeholder="customer@email.com"
                value={buyerEmail}
                onChange={e => setBuyerEmail(e.target.value)}
                required={deliveryType === 'eticket'}
                style={{ width: '100%' }}
              />
            </div>
          </div>

          {/* 2 Delivery Options */}
          <div>
            <label style={labelStyle}>Ticket Delivery Option *</label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setDeliveryType('physical')}
                style={{
                  padding: '12px', borderRadius: '10px', textAlign: 'left', cursor: 'pointer',
                  background: deliveryType === 'physical' ? 'rgba(245,158,11,0.12)' : 'var(--black-3)',
                  border: deliveryType === 'physical' ? '1.5px solid var(--gold)' : '1px solid rgba(255,255,255,0.08)',
                }}
              >
                <p style={{ color: deliveryType === 'physical' ? 'var(--gold)' : 'var(--white)', fontSize: '13px', fontWeight: '700' }}>
                  🎟️ Physical Handed
                </p>
                <p style={{ color: 'var(--gray-mid)', fontSize: '11px', marginTop: '3px' }}>
                  Given physical ticket at desk
                </p>
              </button>

              <button
                type="button"
                onClick={() => setDeliveryType('eticket')}
                style={{
                  padding: '12px', borderRadius: '10px', textAlign: 'left', cursor: 'pointer',
                  background: deliveryType === 'eticket' ? 'rgba(34,197,94,0.12)' : 'var(--black-3)',
                  border: deliveryType === 'eticket' ? '1.5px solid #4ade80' : '1px solid rgba(255,255,255,0.08)',
                }}
              >
                <p style={{ color: deliveryType === 'eticket' ? '#4ade80' : 'var(--white)', fontSize: '13px', fontWeight: '700' }}>
                  📧 Send E-Ticket
                </p>
                <p style={{ color: 'var(--gray-mid)', fontSize: '11px', marginTop: '3px' }}>
                  Email QR ticket + invoice
                </p>
              </button>
            </div>
          </div>

          {deliveryType === 'physical' && buyerEmail.trim() && (
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: 'var(--gray-light)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={sendEmail}
                onChange={e => setSendEmail(e.target.checked)}
                style={{ accentColor: 'var(--gold)' }}
              />
              Email Invoice PDF to customer
            </label>
          )}

          {/* Total Bill Summary */}
          <div style={{
            background: '#0a0a0a', border: '1px solid rgba(245,158,11,0.3)',
            borderRadius: '10px', padding: '14px 18px',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          }}>
            <span style={{ color: 'var(--gray-mid)', fontSize: '12px', fontWeight: '600', textTransform: 'uppercase' }}>
              Total Bill
            </span>
            <span style={{ fontFamily: 'var(--font-display)', fontSize: '26px', color: 'var(--gold)', letterSpacing: '1px' }}>
              PKR {totalAmount.toLocaleString()}
            </span>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="btn-gold"
            style={{ width: '100%', padding: '13px', fontSize: '14px', opacity: submitting ? 0.6 : 1 }}
          >
            {submitting
              ? '⏳ Saving Invoice…'
              : deliveryType === 'eticket'
                ? '💾 Save Invoice & Send E-Ticket'
                : '💾 Save Invoice (Physical Given)'}
          </button>
        </form>

        {/* RIGHT: Saved Invoices Portal */}
        <div style={{
          background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.06)',
          borderRadius: '14px', padding: '24px',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '18px' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '18px', letterSpacing: '2px', color: 'var(--white)' }}>
              SAVED ON-SPOT INVOICES
            </h2>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <select
                className="input"
                value={filterEventId}
                onChange={e => setFilterEventId(e.target.value)}
                style={{ width: 'auto', padding: '7px 10px', fontSize: '12px' }}
              >
                <option value="">All Events</option>
                {events.map(ev => <option key={ev.id} value={ev.id}>{ev.name}</option>)}
              </select>
              <input
                className="input"
                placeholder="Search customer / invoice…"
                value={search}
                onChange={e => setSearch(e.target.value)}
                style={{ width: '200px', padding: '7px 10px', fontSize: '12px' }}
              />
            </div>
          </div>

          {loading ? (
            <p style={{ color: 'var(--gray-mid)', fontSize: '13px', padding: '24px 0' }}>Loading invoices…</p>
          ) : filtered.length === 0 ? (
            <p style={{ color: 'var(--gray-mid)', fontSize: '13px', padding: '24px 0' }}>
              No on-spot invoices recorded yet.
            </p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="admin-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Customer</th>
                    <th>Event</th>
                    <th>Delivery</th>
                    <th>Amount</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(inv => {
                    const [invPart, methodPart] = (inv.lemon_order_id || '').split('|')
                    const invNum = invPart && invPart.startsWith('INV-')
                      ? invPart
                      : `INV-${inv.id.slice(-6).toUpperCase()}`
                    const isEticket = inv.added_by === 'onspot_eticket'
                    const dateStr = new Date(inv.created_at).toLocaleDateString('en-PK', {
                      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
                    })

                    return (
                      <tr key={inv.id}>
                        <td>
                          <p style={{ color: 'var(--gold)', fontWeight: '700', fontSize: '12px' }}>{invNum}</p>
                          <p style={{ color: 'var(--gray-dark)', fontSize: '11px' }}>{dateStr}</p>
                        </td>
                        <td>
                          <p style={{ color: 'var(--white)', fontWeight: '600', fontSize: '13px' }}>{inv.buyer_name}</p>
                          <p style={{ color: 'var(--gray-mid)', fontSize: '11px' }}>
                            {inv.buyer_phone || (inv.buyer_email?.startsWith('walkin-') ? 'Walk-in' : inv.buyer_email)}
                          </p>
                        </td>
                        <td>
                          <p style={{ color: 'var(--gray-light)', fontSize: '12px' }}>{inv.events?.name || '—'}</p>
                          <p style={{ color: 'var(--gray-dark)', fontSize: '11px' }}>
                            Qty: {inv.quantity || inv.tickets?.length || 1} · {methodPart || 'CASH'}
                          </p>
                        </td>
                        <td>
                          <span style={{
                            display: 'inline-block', padding: '3px 9px', borderRadius: '12px', fontSize: '10px', fontWeight: '700',
                            background: isEticket ? 'rgba(34,197,94,0.12)' : 'rgba(245,158,11,0.12)',
                            border: `1px solid ${isEticket ? 'rgba(34,197,94,0.35)' : 'rgba(245,158,11,0.35)'}`,
                            color: isEticket ? '#4ade80' : 'var(--gold)',
                          }}>
                            {isEticket ? '📧 E-Ticket' : '🎟️ Physical'}
                          </span>
                        </td>
                        <td>
                          <p style={{ fontFamily: 'var(--font-display)', fontSize: '15px', color: 'var(--white)' }}>
                            PKR {Number(inv.total_amount || 0).toLocaleString()}
                          </p>
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={() => handleDownloadInvoice(inv)}
                              disabled={downloadingId === inv.id}
                              style={{
                                background: 'transparent', border: '1px solid rgba(255,255,255,0.15)',
                                color: 'var(--gray-light)', fontSize: '11px', fontWeight: '600',
                                padding: '5px 10px', borderRadius: '6px', cursor: 'pointer',
                              }}
                            >
                              {downloadingId === inv.id ? '⏳…' : '📥 Invoice PDF'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteInvoice(inv, invNum)}
                              disabled={deletingId === inv.id}
                              style={{
                                background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
                                color: '#f87171', fontSize: '11px', fontWeight: '600',
                                padding: '5px 9px', borderRadius: '6px', cursor: deletingId === inv.id ? 'not-allowed' : 'pointer',
                              }}
                            >
                              {deletingId === inv.id ? '…' : 'Delete'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

      </div>
    </div>
  )
}

const labelStyle = {
  color: 'var(--gray-mid)',
  fontSize: '10px',
  fontWeight: '600',
  letterSpacing: '1px',
  textTransform: 'uppercase',
  display: 'block',
  marginBottom: '6px',
}
