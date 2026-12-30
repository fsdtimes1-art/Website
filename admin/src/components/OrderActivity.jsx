import { useMemo } from 'react'

export function PaymentMatches({order}) {
  if (!order.payment_matches?.length) return null
  return <section className="payment-matches">
    <strong>Possible duplicate payment</strong>
    {order.payment_matches.map((m,i)=><p key={i}>
      #{m.order} · {m.event} · {m.status.replaceAll('_',' ')} — {[m.reference && 'same reference',m.image && 'same proof'].filter(Boolean).join(' + ')}
    </p>)}
    <small>Check the original bank credit before approving. Up to six matches per type are shown.</small>
  </section>
}

export default function OrderActivity({order}) {
  const entries = useMemo(()=>{
    const rows = [
      [order.created_at,'Order created'],
      [order.proof_submitted_at,'Latest proof submitted'],
      [order.reviewed_at,'Last review' + (order.reviewed_by ? ' by '+order.reviewed_by : '')]
    ]
    for (const ticket of order.tickets || []) {
      const seat = ticket.seat_number || ticket.id.slice(-8)
      rows.push([ticket.scanned_at,seat+' checked in'],[ticket.voided_at,seat+' voided'])
    }
    return rows.filter(([date])=>date && Number.isFinite(Date.parse(date))).sort((a,b)=>Date.parse(a[0])-Date.parse(b[0]))
  },[order])
  return <div className="order-activity">
    <PaymentMatches order={order}/>
    <h3>Activity timeline</h3>
    <ol>{entries.map(([date,label],i)=><li key={i}>
      <time dateTime={date}>{new Date(date).toLocaleString('en-PK',{timeZone:'Asia/Karachi',dateStyle:'medium',timeStyle:'short'})} PKT</time>
      {label}
    </li>)}</ol>
    <p>Current status · {order.status.replaceAll('_',' ')} · {order.tickets?.length || 0} tickets issued {order.email_status && ' · Email '+order.email_status}</p>
  </div>
}
