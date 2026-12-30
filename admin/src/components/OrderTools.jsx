import {useState} from 'react'
import {orderNotes,addOrderNote,customerHistory,undoApproval,eventChecks,setEventCheck} from '../lib/api'

function date(value){
  return value ? new Date(value).toLocaleString('en-PK',{timeZone:'Asia/Karachi',dateStyle:'medium',timeStyle:'short'})+' PKT' : 'Date unavailable'
}
function useOperation(){
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  async function run(fn){
    setBusy(true);setError('')
    try {await fn()} catch(e){setError(e.message)} finally {setBusy(false)}
  }
  const feedback=busy?<p role="status">Updating…</p>:error?<p role="alert">{error}</p>:null
  return {busy,run,feedback}
}
export function RiskAlerts({order}){
  const signals=order.risk_signals||[]
  if(!signals.length&&!order.tickets?.some(t=>t.ft_suspended))return null
  return <section className="payment-matches">
    {order.tickets?.some(t=>t.ft_suspended)&&<p>Approval reversed. Previous QR codes are disabled.</p>}
    {signals.map(signal=><p key={signal}>{signal}</p>)}
    <small>Verify the bank credit manually. Shared contacts can have legitimate explanations.</small>
  </section>
}
export default function OrderTools({order,onChange}){
  const {busy,run,feedback}=useOperation()
  const [panel,setPanel]=useState(''),[notes,setNotes]=useState([]),[history,setHistory]=useState(null)
  const [body,setBody]=useState(''),[reason,setReason]=useState('')
  const eligible=order.status==='completed' && order.managed_checkout && order.total_amount>0 &&
    ['','direct_transfer','whatsapp'].includes(order.added_by||'') && order.proof_storage_path && order.reviewed_at &&
    order.proof_submitted_at && order.tickets?.length===order.quantity &&
    !order.tickets.some(t=>t.voided||t.scanned||t.scanned_at||(t.refund_status&&t.refund_status!=='none'))
  function open(id){
    const next=panel===id?'':id
    setPanel(next)
    run(async()=>{
      if(next==='notes')setNotes(await orderNotes(order.id))
      if(next==='history')setHistory(await customerHistory(order.id))
    })
  }
  function save(e){
    e.preventDefault()
    run(async()=>{
      const n=await addOrderNote(order.id,body.trim())
      setNotes(prev=>[n,...prev]);setBody('')
    })
  }
  function reverse(e){
    e.preventDefault()
    if(!window.confirm('Disable all current QR codes and return this order to review? Seats stay reserved. This does not refund the buyer.'))return
    run(async()=>{
      await undoApproval(order.id,order.reviewed_at,reason.trim())
      setPanel('');setReason('')
      await onChange()
    })
  }
  return <div className="case-tools">
    <RiskAlerts order={order}/>
    <div className="case-tabs">
      {[['notes','Internal notes'],['history','Customer history'],...(eligible?[['undo','Undo approval']]:[])].map(([id,label])=>
        <button key={id} disabled={busy} aria-expanded={panel===id} onClick={()=>open(id)}>{label}</button>)}
    </div>
    {feedback}
    {panel==='notes'&&<section>
      <form onSubmit={save}>
        <label>Staff only · Never included in customer messages
          <textarea value={body} onChange={e=>setBody(e.target.value)} maxLength={1000} placeholder="Add an internal note…" required/>
        </label>
        <button disabled={busy||!body.trim()}>Save note</button>
      </form>
      {!feedback&&!notes.length&&<p>No notes yet.</p>}
      {notes.map(n=><article key={n.id}><small>{n.kind==='undo'&&'Approval reversed · '}{n.actor} · {date(n.created_at)}</small><p>{n.body}</p></article>)}
    </section>}
    {panel==='history'&&history&&<section>
      <p>Up to 50 recent orders with the same {history.field==='buyer_email'?'email':'phone number'}, including this order. Shared contacts may represent different guests.</p>
      {history.orders.map(o=><article key={o.id}>
        <strong>#{o.ref} · {o.event} {o.id===order.id?'(current)':''}</strong>
        <p>{date(o.date)} · {o.status.replaceAll('_',' ')} · PKR {Number(o.amount||0).toLocaleString()} · {o.entered}/{o.qty} entered</p>
      </article>)}
    </section>}
    {panel==='undo'&&eligible&&<form onSubmit={reverse}>
      <p>Old tickets will stop working. Proof and seats stay reserved for review. No refund or automatic buyer notification is sent.</p>
      <label>Internal reason<textarea required minLength={5} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <button disabled={busy||reason.trim().length<5}>Return to review</button>
    </form>}
  </div>
}

const tasks=[
  ['tickets','Confirm ticket prices and capacity'],
  ['bank','Check transfer instructions and receiving account'],
  ['queue','Resolve reviews and delivery issues'],
  ['scanner','Test gate devices and QR scanning'],
  ['staff','Assign gates and check staff access'],
  ['backup','Confirm backup connectivity and power']
]
export function EventChecklist({eventId}){
  const {busy,run,feedback}=useOperation()
  const [items,setItems]=useState(null)
  function update(item,done){
    run(async()=>{
      if(!item)return setItems(await eventChecks(eventId))
      const row=await setEventCheck(eventId,item,done)
      setItems(prev=>[...prev.filter(x=>x.item!==item),row])
    })
  }
  return <details className="event-checks" onToggle={e=>{if(e.currentTarget.open&&eventId)update()}}>
    <summary>Event checklist {items&&' · '+items.filter(x=>x.done).length+'/'+tasks.length+' ready'}</summary>
    {!eventId&&<p>Select an event above to open its checklist.</p>}
    {feedback}
    {items&&<div>{tasks.map(([id,label])=>{
      const row=items.find(x=>x.item===id)
      return <label key={id}>
        <input type="checkbox" disabled={busy} checked={!!row?.done} onChange={e=>update(id,e.target.checked)}/>
        <span>{label}{row?.done&&<small>{row.actor} · {date(row.updated_at)}</small>}</span>
      </label>
    })}</div>}
  </details>
}
