import {useState} from 'react'
import {parseStatement,reconcile} from '../lib/reconcile.mjs'
import {getPurchases,reviewPurchase} from '../lib/api'

const money=n=>n?'PKR '+(n/100).toLocaleString('en-PK',{minimumFractionDigits:2}):'Invalid'
export default function BankCheck({find}){
  const [report,setReport]=useState([]),[error,setError]=useState('')
  const [busy,setBusy]=useState(false),[mode,setMode]=useState('all'),[limit,setLimit]=useState(40)
  const [batchApproving,setBatchApproving]=useState(false)
  const filtered=report.filter(r=>mode==='all'||(mode==='missing'?!r.credits.length:r.credits.length&&r.state===mode))
  const matchedReview=report.filter(r=>r.state==='under_review'&&r.credits.length&&r.claims.length===1&&r.claims[0].id)
  async function approveAllMatched(){
    if(!matchedReview.length)return
    if(!window.confirm(`Approve ${matchedReview.length} matched under-review order(s) and issue e-tickets?`))return
    setBatchApproving(true);setError('')
    let ok=0,fail=0
    for(const r of matchedReview){
      try{await reviewPurchase(r.claims[0].id,{action:'approve',bankChecked:true});ok++}catch{fail++}
    }
    setBatchApproving(false)
    window.alert(`Batch complete: ${ok} approved${fail?`, ${fail} failed`:''}. Re-import CSV or refresh orders.`)
    setReport([])
  }
  async function check(e){
    const file=e.target.files?.[0]
    e.target.value=''
    if(!file)return
    setError('');setReport([]);setBusy(true)
    try{
      if(file.size>1024*1024)throw Error('Choose a CSV up to 1 MB.')
      const rows=parseStatement(await file.text())
      const result=reconcile(rows,await getPurchases(null))
      setReport(result);setLimit(40);setMode('all')
    }catch(err){setError(err.message)}finally{setBusy(false)}
  }
  return <details style={{marginBottom:20,padding:16,border:'1px solid #ffffff25',borderRadius:12,background:'var(--black-2)'}}>
    <summary style={{color:'var(--gold)',cursor:'pointer',fontWeight:700}}>Bank reconciliation · All events</summary>
    <p style={{margin:'14px 0',lineHeight:1.6}}>Import incoming PKR credits only. Use Reference and Credit columns. Keep leading zeros. Your file stays in this browser. Results are a snapshot and never approve payments.</p>
    <a style={{color:'var(--gold)'}} href="data:text/csv;charset=utf-8,Reference%2CCredit%0D%0A" download="bank-credits.csv">CSV template</a>
    <input style={{margin:14,maxWidth:'90%'}} type="file" accept=".csv" disabled={busy} onChange={check}/>
    {busy&&'Checking orders...'}
    {error&&<p role="alert">{error}</p>}
    {!!report.length&&<>
      <div style={{display:'flex',gap:8,flexWrap:'wrap',margin:'12px 0'}}>
        {[['all','All refs'],['exception','Check'],['under_review','Review'],['completed','Approved'],['correction_requested','Correction'],['missing','Outside file']].map(([id,label])=>
          <button key={id} className={mode===id?'btn-gold':'btn-secondary'} onClick={()=>{setMode(id);setLimit(40)}}>{label} ({report.filter(r=>id==='all'||(id==='missing'?!r.credits.length:r.credits.length&&r.state===id)).length})</button>)}
        {matchedReview.length>0&&<button className="btn-gold" disabled={batchApproving} onClick={approveAllMatched}>{batchApproving?'Approving…':`✓ Approve All Matched (${matchedReview.length})`}</button>}
        <button className="btn-secondary" onClick={()=>setReport([])}>Clear</button>
      </div>
      <small>Outside file includes other dates and events. Verify the receiving account and screenshot before approval. Re-import after changes.</small>
      <div style={{maxHeight:400,overflow:'auto',marginTop:12}}>
        {filtered.slice(0,limit).map(r=><div key={r.key} style={{padding:'14px 0',borderTop:'1px solid #ffffff20',display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))',gap:10,overflowWrap:'anywhere'}}>
          <div><strong>{r.key}</strong>{r.credits.map(c=><p key={c.record}>#{c.record} · {money(c.credit)}</p>)}</div>
          <div>{r.claims.map((c,i)=><p key={i}>{c.event} · {c.order} · {money(c.due)} · {c.status.replaceAll('_',' ')}</p>)}</div>
          <div style={{color:r.state==='exception'?'#ffbb75':'#89dfcb'}}>{r.label}</div>
          {!!r.claims.length&&<button className="btn-secondary" onClick={()=>find(r)}>Find orders ↓</button>}
        </div>)}
        {filtered.length>limit&&<button className="btn-secondary" onClick={()=>setLimit(limit+40)}>Show more</button>}
      </div>
    </>}
  </details>
}
