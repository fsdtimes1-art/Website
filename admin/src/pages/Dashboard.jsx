import {EventChecklist} from '../components/OrderTools'
import {CalendarPlus, ScanLine, RefreshCw, FileDown, ClipboardCheck, MessageCircle, Clock, Flag} from 'lucide-react'
import {useState,useEffect} from 'react'
import {Link,useSearchParams} from 'react-router-dom'
import {getDashboard,recordCollection,closingPdf,getWaitlistReady,notifyEventWaitlist,retryFailedAlerts,runMaintenanceCleanup,getStorageHealth,purgeOldProofs} from '../lib/api'
import './reports.css'

const n=x=>Number(x||0).toLocaleString('en-PK')
function download(blob,name){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob)
  a.download='FT-'+name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
function Grid({title,cols,rows,action}) {
  function csv(){
    const cell=x=>'"'+(/^[\s]*[=+@-]/.test(String(x))&&typeof x==='string'?"'":'')+String(x??'').replaceAll('"','""')+'"'
    const file=[cols,...rows].map(row=>row.map(cell).join(',')).join('\r\n')
    download(new Blob(['\uFEFF',file],{type:'text/csv;charset=utf-8'}),title+'.csv')
  }
  return <section className="ft-box">
    <header><h2>{title}</h2><button disabled={!rows.length} onClick={csv}>Export CSV</button></header>
    {rows.length?<div className="ft-scroll"><table><thead><tr>{cols.map(x=><th key={x}>{x}</th>)}{action&&<th>Action</th>}</tr></thead>
    <tbody>{rows.map((row,i)=><tr key={i}>{row.map((x,j)=><td key={j} data-col={cols[j]}>{typeof x==='number'?n(x):x}</td>)}{action&&<td data-col="Action">{action(i)}</td>}</tr>)}</tbody></table></div>:<p>No records for this selection.</p>}
  </section>
}
function Numbers({rows}){
  return <div className="ft-numbers">{rows.map(([label,value,hint])=><article key={label}>
    <span>{label}</span><strong>{n(value)}</strong><small>{hint}</small></article>)}</div>
}
export default function Dashboard(){
  const [params,setParams]=useSearchParams()
  const eventId=params.get('event')||''
  const view=params.get('view')||'electronic'
  const liveMode=view==='live'
  const range=params.get('range')||'all'
  const [d,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [revision,refresh]=useState(0),[target,setTarget]=useState(null)
  const [time,setTime]=useState('')
  const [waitlistReady,setWaitlistReady]=useState([])
  const [notifyingId,setNotifyingId]=useState('')
  const [retryingAlerts,setRetryingAlerts]=useState(false)
  const [health,setHealth]=useState(null)
  useEffect(()=>{
    let live=true
    setError('')
    Promise.all([getDashboard(eventId,range),getWaitlistReady().catch(()=>[]),getStorageHealth().catch(()=>null)]).then(([result,wl,st])=>{
      if(live){
        setData(result)
        setWaitlistReady(Array.isArray(wl)?wl:[])
        setHealth(st)
        setTime(new Date().toLocaleTimeString('en-PK',{hour:'2-digit',minute:'2-digit'}))
      }
    }).catch(e=>live&&setError(e.message))
    return ()=>{live=false}
  },[eventId,range,revision])
  async function submit(e){
    e.preventDefault()
    const form=new FormData(e.currentTarget)
    const amount=Number(form.get('amount'))*Number(form.get('direction'))
    if(!window.confirm('Record PKR '+n(amount)+' for '+target.seller+'? This entry stays in the ledger.'))return
    setBusy(true)
    try{
      await recordCollection({seller:target.seller,eventId:target.eventId,amount,reference:form.get('reference')})
      setTarget(null);refresh(v=>v+1)
    }catch(err){window.alert(err.message)}finally{setBusy(false)}
  }
  const p=d?.physicalTickets
  const a=d?.analytics||{views:0,selects:0,checkouts:0,proofs:0,completed:0,conversionRate:0,byEvent:[]}
  const tabs=[['electronic','E-tickets'],['paper','Physical tickets'],['gate','Attendance'],['analytics','Analytics'],['review','Review queue']].concat(d?.archive.length?[['archive','Archive']]:[])
  return <div className="ft-reports">
    <header><div><small>OPERATIONS</small><h1>{liveMode?'Event mode':'Event overview'}</h1></div>
      <div className="ft-actions">
        <select aria-label="Select event" value={eventId} onChange={e=>{setData(null);setParams({view,event:e.target.value})}}>
          <option value="">All events</option>{d?.eventsList.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        <button onClick={()=>refresh(v=>v+1)}><RefreshCw size={15}/>Refresh</button>
        <button className="primary" aria-pressed={liveMode} onClick={()=>setParams({view:liveMode?'electronic':'live',event:eventId})}>{liveMode?'Exit event mode':'Event mode'}</button>
        {!liveMode && <button disabled={!d} onClick={async()=>{try{download(await closingPdf(eventId),'closing.pdf')}catch(err){setError(err.message)}}}><FileDown size={16}/>Closing PDF</button>}
      </div>
    </header>
    <div className="ft-shortcuts">
      {!liveMode && <Link to="/events/new"><CalendarPlus size={16}/>Create event</Link>}
      {liveMode && <Link to={"/purchases?view=issues&event="+encodeURIComponent(eventId)}>Delivery issues</Link>}
      {!d && <Link to={'/purchases?view=review&event='+encodeURIComponent(eventId)}>Review payments</Link>}
      <Link to="/scan"><ScanLine size={16}/>Open scanner</Link>
      {d && <small>Updated {time}</small>}
    </div>
    <EventChecklist key={eventId} eventId={eventId}/>
    {error&&<p role="alert">{error}</p>}
    {!d&&!error&&<p>Loading report...</p>}
    {d&&<>
      <div className="ft-tray">
        <Link to={'/purchases?view=review&event='+encodeURIComponent(eventId)}><ClipboardCheck/>Review payments<b>{d.awaitingReview}</b></Link>
        <Link to={'/purchases?view=whatsapp&event='+encodeURIComponent(eventId)}><MessageCircle/>WhatsApp<b>{d.whatsapp}</b></Link>
        <Link to={'/purchases?view=holds&event='+encodeURIComponent(eventId)}><Clock/>Awaiting proof<b>{d.waiting}</b></Link>
        <button onClick={()=>setParams({view:'review',event:eventId})}><Flag/>Flagged<b>{d.flags.length}</b></button>
      </div>
      {!liveMode && waitlistReady.length>0&&<div className="ft-waitlist-banner">
        <div>
          <strong>Seats reopened for waitlisted buyers</strong>
          <span>{waitlistReady.map(w=>`${w.eventName}: ${w.waiting} waiting (${w.categories.join(', ')})`).join(' · ')}</span>
        </div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          {waitlistReady.map(w=><button key={w.eventId} className="primary" disabled={notifyingId===w.eventId} onClick={async()=>{setNotifyingId(w.eventId);try{const res=await notifyEventWaitlist(w.eventId);window.alert(res.message||`Notified ${res.notified||0} waitlisted buyer(s).`);refresh(v=>v+1)}catch(err){window.alert(err.message)}finally{setNotifyingId('')}}}>
            {notifyingId===w.eventId?'Sending…':`Notify ${w.eventName}`}
          </button>)}
        </div>
      </div>}
      {!liveMode && <nav aria-label="Reports">{tabs.map(([id,label])=><button key={id} aria-pressed={view===id} onClick={()=>setParams({view:id,event:eventId})}>{label}</button>)}</nav>}
      {view==='electronic'&&<>
        <Numbers rows={[
          ['Ticket Sales (Excl. Fee)', d.netTicketSales ?? d.netRevenue, 'Client / ticket face value'],
          ['Service Fees (FT) / PKR', d.netServiceFees ?? 0, 'Faisalabad Times charges'],
          ['Net Gross / PKR', d.netRevenue, 'Ticket sales + service fees'],
          ['Voided / Trial / PKR', d.voidedRevenue, n(d.voidedTickets)+(d.voidedTickets===1?' ticket':' tickets')],
          ['Active e-tickets', d.paid+d.free, n(d.paid)+' paid / '+n(d.free)+' free'],
        ]}/>
        <Grid title="E-ticket sales" cols={['Event','Channel','Orders','Booked','Ticket Sales (Excl. Fee)','Service Fee (PKR)','Voided PKR','Net Gross (PKR)']} rows={d.closing.map(r=>[r.event,r.source,r.orders,r.qty,r.ticketSales??r.net,r.serviceFees??0,r.voidValue,r.net])}/>
        <p>Ticket Sales exclude Faisalabad Times service fees; Net Gross includes both. Voids &amp; trial scans reduce net totals automatically. Physical receipts and historical invoices are excluded.</p>
      </>}
      {view==='paper'&&<>
        <Numbers rows={[['Balance / PKR',p.balance,'Expected less received'],['Expected / PKR',p.expected,'Active paid stock'],['Received / PKR',p.received,'Distributor receipts'],['Active paper tickets',p.active,n(p.inactive)+' inactive / '+n(p.voided)+' void']]}/>
        <Grid title="Distributor balances" cols={['Event','Distributor','Paid','Other','Expected','Received','Balance']} rows={d.distributors.map(r=>[r.event,r.seller||'Unassigned',r.paid,r.other,r.expected,r.received,r.balance])}
          action={i=>d.distributors[i].seller?<button onClick={()=>setTarget(d.distributors[i])}>Record receipt</button>:<Link to="/physical-tickets">Assign</Link>}/>
        <p>Expected uses face value at activation. PR, sponsor and complimentary stock have no expected cash. {p.estimated} older tickets use current prices. {p.unknown} lack price or batch information. Negative balances indicate a credit. Reconcile before changing a batch tag or seller.</p>
        <Grid title="Collection history" cols={['Date (PKT)','Event','Distributor','Reference','PKR','Recorded by']} rows={[...d.receipts].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(r=>[new Date(r.created_at).toLocaleString('en-GB',{timeZone:'Asia/Karachi'}),r.event,r.seller,r.reference,r.amount,r.actor])}/>
      </>}
      {(liveMode || view==='gate')&&<>
        <Numbers rows={[['E-ticket entries',d.scannedTickets,n(d.remainingTickets)+' remaining'],['Paper entries',p.scanned,n(p.remaining)+' remaining'],['Paper generated',p.total,n(p.active)+' active'],['Passes issued',d.eventPasses.reduce((s,r)=>s+r.count,0),'Reusable credentials']]}/>
        <Grid title="Entry progress" cols={['Type','Entered','Remaining','Active']} rows={[[ 'E-ticket',d.scannedTickets,d.remainingTickets,d.paid+d.free],['Physical',p.scanned,p.remaining,p.active]]}/>
        <Grid title="Event passes" cols={['Type','Issued']} rows={d.eventPasses.map(r=>[r.name,r.count])}/>
      </>}
      {view==='analytics'&&<>
        <div className="ft-range-bar">
          <span>Period:</span>
          {[['today','Today'],['7d','Last 7 days'],['all','All time']].map(([r,label])=>
            <button key={r} aria-pressed={range===r} onClick={()=>setParams({view:'analytics',event:eventId,range:r})}>{label}</button>
          )}
        </div>
        <Numbers rows={[['Event page views',a.views,'Unique session visits'],['Selected ticket',a.selects,'Added to order'],['Reached checkout',a.checkouts,n(a.abandoned||0)+' abandoned before proof'],['Conversion rate',a.conversionRate+'%',n(a.completed)+' completed / '+n(a.proofs)+' proofs']]}/>
        <Grid title="Shopify-style Event Funnel" cols={['Event','Page Views','Selected Ticket','Reached Checkout','Abandoned','Proofs Submitted','Completed Orders','Conversion %']} rows={a.byEvent.filter(r=>!eventId||r.eventId===eventId).map(r=>[r.event,r.views,r.selects,r.checkouts,r.abandoned||0,r.proofs,r.completed,r.rate+'%'])}/>
        <Grid title="Traffic & Promoter Sources (UTM)" cols={['Source (?utm_source= / ?ref=)','Page Views','Selected Ticket','Reached Checkout','Proofs Submitted','Paid Orders','Revenue (PKR)']} rows={(a.bySource||[]).map(s=>[s.source,s.views,s.selects,s.checkouts,s.proofs,s.orders||0,s.revenue||0])}/>
        <p>Simple live funnel tracked directly on your website (no GA4 complexity). Session deduplication prevents page refreshes from inflating views.</p>
      </>}
      {view==='review'&&<>
        <Numbers rows={[['Flagged orders',d.flags.length,'Check before approval'],['Incomplete issuance',d.missingTickets,'Check ticket delivery'],['Failed emails',d.failedEmails,'Retry from orders']]}/>
        <div style={{display:'flex',gap:10,flexWrap:'wrap',marginBottom:12}}>
          <button disabled={retryingAlerts} onClick={async()=>{setRetryingAlerts(true);try{await retryFailedAlerts();refresh(v=>v+1)}catch(err){window.alert(err.message)}finally{setRetryingAlerts(false)}}}>
            {retryingAlerts?'Retrying alerts…':'Retry Failed Order Alerts'}
          </button>
          <button onClick={async()=>{try{const r=await runMaintenanceCleanup();window.alert(`Cleanup complete (${r.expired||0} expired holds cleared, old logs pruned).`);refresh(v=>v+1)}catch(err){window.alert(err.message)}}}>
            🧹 Free Up Storage &amp; Old Logs
          </button>
          <button onClick={async()=>{if(!window.confirm('Purge payment proof images older than 30 days for completed/rejected orders? Order records remain safe.'))return;try{const r=await purgeOldProofs();window.alert(`Purged ${r.purged||0} old proof image(s).`);refresh(v=>v+1)}catch(err){window.alert(err.message)}}}>
            🗑️ Purge Proofs &gt; 30 Days{health?.purgeableProofs ? ` (${health.purgeableProofs})` : ''}
          </button>
          <Link to={'/purchases?view=issues&event='+encodeURIComponent(eventId)} style={{alignSelf:'center'}}>Open delivery issues</Link>
        </div>
        {health&&<div className="ft-health-strip">
          <span><strong>Supabase Free-Tier Health:</strong></span>
          <span>Orders: {n(health.purchases)}</span>
          <span>Tickets: {n(health.tickets)}</span>
          <span>Analytics rows: {n(health.funnelRows)}</span>
          <span>Audit rows: {n(health.activityRows)}</span>
          <span>Old proofs (&gt;30d): {n(health.purgeableProofs)}</span>
        </div>}
        <Grid title="Payments to inspect" cols={['Reference','Review reason']} rows={d.flags.map(r=>[r.ref,r.reasons.join(', ')])} action={i=><Link to={'/purchases?view=review&q='+encodeURIComponent(d.flags[i].ref)}>Inspect</Link>}/>
      </>}
      {view==='archive'&&<Grid title="Historical invoices excluded from sales" cols={['Event','Reference','Type','Net PKR']} rows={d.archive.map(r=>[r.event,r.ref,r.type,r.net])}/>}
    </>}
    {target&&<dialog ref={el=>{if(el&&!el.open)el.showModal()}} onCancel={()=>setTarget(null)}>
      <form onSubmit={submit}><h2>{target.seller}</h2><p>{target.event} / PKR {n(target.balance)} balance</p>
      <label>Entry type<select name="direction"><option value="1">Payment received</option><option value="-1">Reverse collection</option></select></label>
      <label>Amount (PKR)<input type="number" name="amount" required min="1" max="100000000"/></label>
      <label>Unique receipt or correction reference<input name="reference" minLength={3} maxLength={64} required/></label>
      <button disabled={busy} className="primary">Save entry</button><button type="button" disabled={busy} onClick={()=>setTarget(null)}>Cancel</button></form>
    </dialog>}
  </div>
}
