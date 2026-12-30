import EventLinks from '../components/EventLinks'
import {useState,useEffect} from 'react'
const base=(import.meta.env.VITE_USE_SAME_ORIGIN_API==='true'?'':import.meta.env.VITE_API_URL||'')+'/api/my-tickets'
const card={background:'#0e1725',border:'1px solid #283d56',borderRadius:16,padding:22,marginTop:14}
const button={background:'#51dcef',border:0,color:'#061223',borderRadius:9,padding:'12px 18px',fontWeight:700,cursor:'pointer'}
function LivePass({url,token,close}){
  const [image,setImage]=useState(''),[remaining,setRemaining]=useState(0)
  const [error,setError]=useState(''),[retry,setRetry]=useState(0)
  useEffect(()=>{
    let stopped=false,timer,clock
    async function refresh(){
      const start=Date.now()
      const controller=new AbortController()
      const deadline=setTimeout(()=>controller.abort(),8000)
      try{
        const res=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token},cache:'no-store',signal:controller.signal})
        if(res.status===401)throw Error('Your link expired. Close it and request another email.')
        if(res.status===409)throw Error('Ticket used or unavailable. Check with gate staff.')
        if(!res.ok)throw Error()
        const data=await res.json()
        if(stopped)return
        const until=start+data.ttl
        const tick=()=>setRemaining(Math.max(0,Math.ceil((until-Date.now())/1000)))
        clearInterval(clock)
        tick()
        setImage(data.image)
        clock=setInterval(tick,500)
        timer=setTimeout(refresh,Math.max(2000,until-Date.now()-5000))
      }catch(err){
        if(!stopped){
          clearInterval(clock)
          setImage('')
          setError(err.message.startsWith('Your link')||err.message.startsWith('Ticket used')?err.message:'Check your connection and refresh the QR.')
        }
      }finally{clearTimeout(deadline)}
    }
    const resume=()=>{if(!document.hidden)setRetry(n=>n+1)}
    document.addEventListener('visibilitychange',resume)
    setError('');setImage('')
    timer=setTimeout(refresh,100)
    return ()=>{stopped=true;clearInterval(clock);clearTimeout(timer);document.removeEventListener('visibilitychange',resume)}
  },[url,token,retry])
  return <div style={{textAlign:'center',paddingTop:16}} aria-live="polite">
    {error?<><p>{error}</p><button style={button} onClick={()=>setRetry(n=>n+1)}>Retry</button></>:image&&remaining>0?
      <><img src={image} alt="Live admission code" style={{width:'min(100%,320px)',borderRadius:10}}/>
      <p aria-live="off">Valid for {remaining}s · Refreshes automatically</p></>:<p>Refreshing code...</p>}
    <button style={{...button,margin:10}} onClick={close}>Hide code</button>
  </div>
}
export default function MyTickets(){
  const [active,setActive]=useState(null)
  const [token,setToken]=useState(()=>new URLSearchParams(window.location.hash.slice(1)).get('access'))
  const [rows,setRows]=useState(null),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false)
  const headers={Authorization:'Bearer '+token}
  useEffect(()=>{
    if(!token)return
    window.history.replaceState(window.history.state,'',window.location.pathname)
    let live=true
    fetch(base,{headers,cache:'no-store'}).then(async res=>{
      if(!res.ok)throw Error()
      const data=await res.json()
      if(live)setRows(data)
    }).catch(()=>{if(live){setToken(null);setMsg('Request a fresh link to open your bookings.')}})
    return ()=>{live=false}
  },[token])
  async function submit(e){
    e.preventDefault();setBusy(true)
    try{
      const res=await fetch(base+'/link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:new FormData(e.currentTarget).get('email')})})
      const data=await res.json()
      setMsg(data.message||data.error)
    }catch{setMsg('Could not reach the server. Please retry.')}finally{setBusy(false)}
  }
  async function pdf(id){
    try{
      const res=await fetch(base+'/'+id+'/pdf?format=json',{headers,cache:'no-store'})
      if(!res.ok) throw Error()
      const body=await res.json()
      const raw=atob(body.pdf)
      if(!raw.startsWith('%PDF-'))throw Error()
      const blob=new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:'application/pdf'})
      const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='FT-tickets.pdf';a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),1500)
    }catch{setMsg('Tickets unavailable. Check your link or contact support.')}
  }
  return <section style={{margin:'auto',maxWidth:720,padding:'130px 18px 90px',minHeight:'80vh',color:'white'}}>
    <h1 style={{fontSize:40}}>My tickets</h1>
    {!token?<form style={{...card,display:'grid',gap:18}} onSubmit={submit}>
      <label>Enter the email you used at checkout. We will send a private booking link.
        <input name="email" type="email" required autoComplete="email" placeholder="Email address" style={{display:'block',width:'100%',marginTop:16,fontSize:16,padding:14,borderRadius:9}}/>
      </label><button disabled={busy} style={button}>{busy?'Sending...':'Email my ticket link'}</button>
    </form>:<>
      <p style={{margin:'12px 0'}}>Only unused, valid tickets can be downloaded. Keep your link private.</p>
      <p style={{margin:'0 0 14px',padding:'10px 14px',borderRadius:10,background:'rgba(81,220,239,0.08)',border:'1px solid rgba(81,220,239,0.28)',color:'#b8e8f5',fontSize:13}}>
        Tip: Venue signal weak? Download your PDF ticket before arriving — static PDF tickets work offline at the gate.
      </p>
      <button style={button} onClick={async()=>{try{const res=await fetch(base,{method:'DELETE',headers});if(!res.ok)throw Error();setActive(null);setRows(null);setToken(null);setMsg('Private link closed.')}catch{setMsg('Could not close the link. Retry.')}}}>Close private link</button>
      {!rows?' Loading...':rows.map(r=><article key={r.id} style={card}>
        <small>{r.ref} / {r.status.replaceAll('_',' ').toUpperCase()}</small>
        <h2 style={{margin:'9px 0'}}>{r.event}</h2>
        <p style={{marginBottom:14}}>{r.quantity} booked · PKR {Number(r.amount).toLocaleString('en-PK')}</p>
        {r.status==="completed"&&<EventLinks links={r.links}/>}
        {!!r.tickets?.length && <div style={{margin:'12px 0',display:'grid',gap:8}}>
          {r.tickets.map(t=><div key={t.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:8,padding:'8px 12px',borderRadius:8,background:'rgba(255,255,255,0.04)',border:'1px solid rgba(255,255,255,0.08)',fontSize:13}}>
            <span><strong>{t.seat}</strong> · {t.buyerName||'Attendee'}</span>
            <div style={{display:'flex',gap:6,alignItems:'center'}}>
              {!t.dynamic && <button type="button" style={{background:'rgba(245,158,11,0.14)',border:'1px solid rgba(245,158,11,0.45)',color:'#fcd34d',borderRadius:6,padding:'4px 10px',fontSize:12,cursor:'pointer'}} onClick={async()=>{
                try{
                  const res=await fetch(`${base}/${r.id}/tickets/${t.id}/png`,{headers,cache:'no-store'})
                  if(!res.ok)throw Error('QR image unavailable.')
                  const blob=await res.blob()
                  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`FT-${t.seat||'ticket'}.png`;a.click()
                  setTimeout(()=>URL.revokeObjectURL(a.href),1500)
                }catch(err){setMsg(err.message)}
              }}>Save QR PNG</button>}
              <button type="button" style={{background:'transparent',border:'1px solid #51dcef',color:'#51dcef',borderRadius:6,padding:'4px 10px',fontSize:12,cursor:'pointer'}} onClick={async()=>{
                const next=window.prompt(`Enter new attendee name for ${t.seat}:`,t.buyerName||'')
                if(!next||!next.trim()||next.trim()===t.buyerName)return
                try{
                  const res=await fetch(`${base}/${r.id}/tickets/${t.id}/attendee`,{method:'PATCH',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({buyerName:next.trim()})})
                  const d=await res.json()
                  if(!res.ok)throw Error(d.error||'Could not update name.')
                  setRows(prev=>prev.map(row=>row.id===r.id?{...row,tickets:row.tickets.map(tk=>tk.id===t.id?{...tk,buyerName:d.ticket.buyer_name}:tk)}:row))
                  setMsg(`Updated ${t.seat} attendee name to ${d.ticket.buyer_name}.`)
                }catch(err){setMsg(err.message)}
              }}>Rename</button>
            </div>
          </div>)}
        </div>}
        {!!r.checkedIn?.length && <div style={{margin:'10px 0',display:'grid',gap:6}}>
          {r.checkedIn.map(t=><div key={t.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'6px 12px',borderRadius:8,background:'rgba(34,197,94,0.08)',border:'1px solid rgba(34,197,94,0.28)',fontSize:12,color:'#86efac'}}>
            <span><strong>{t.seat}</strong> · {t.buyerName||'Attendee'}</span>
            <span>✓ Checked In{t.scannedAt?` at ${new Date(t.scannedAt).toLocaleTimeString('en-PK',{timeZone:'Asia/Karachi',hour:'2-digit',minute:'2-digit'})}`:''}</span>
          </div>)}
        </div>}
        {!!r.available&&<button style={button} onClick={()=>pdf(r.id)}>{r.live?.length?'Booking receipt · PDF':'Download '+r.available+' ticket(s) · PDF'}</button>}
        {!!r.live?.length && <p style={{marginTop:16}}>Open at entry with internet. Use one device per ticket. Each refresh replaces the previous QR.</p>}
        {r.live?.map(t=><div key={t.id} style={{marginTop:12}}>
          <button style={button} onClick={()=>setActive(t.id)}>Show live QR · {t.seat}</button>
          {active===t.id&&<LivePass url={base+'/'+r.id+'/live/'+t.id} token={token} close={()=>setActive(null)}/>}
        </div>)}
      </article>)}
    </>}
    {msg&&<p role="status" style={{marginTop:16}}>{msg}</p>}
  </section>
}
