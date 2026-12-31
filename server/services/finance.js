const db=require('../lib/supabase');
const PDFDocument=require('pdfkit');
const legacy=p=>['onspot_physical','onspot_eticket'].includes(p.added_by);
function totals(rows,key){return rows.reduce((sum,row)=>sum+Number(row[key]||0),0)}
function electronic(p,items,feePerUnit=220){
  const gross=Number(p.total_amount||0);
  const count=items.length||Number(p.quantity||1);
  const voided=items.filter(t=>t.voided).length;
  const entered=items.filter(t=>t.scanned&&!t.voided).length;
  const isFreeOrPr=gross===0||p.added_by==='pr_comp';
  const grossServiceFee=isFreeOrPr?0:Math.min(gross,Number(p.fee_per_person??feePerUnit??0)*count);
  const grossTicketSales=Math.max(0,gross-grossServiceFee);
  const activeCount=Math.max(0,count-voided);
  const netTicketSales=count?Math.round(grossTicketSales*activeCount/count):0;
  const netServiceFee=count?Math.round(grossServiceFee*activeCount/count):0;
  const net=netTicketSales+netServiceFee;
  const voidValue=gross-net;
  return {gross,ticketSales:netTicketSales,serviceFees:netServiceFee,voidValue,net,entered,voided,unscanned:Math.max(0,items.length-voided-entered)};
}
function summarize(events,orders,tickets,paper,batches,prices,receipts,funnel=[],range='all',sources=[]){
  const names=new Map(events.map(e=>[e.id,e.name]));
  const byOrder=new Map();
  for(const t of tickets){
    if(!byOrder.has(t.purchase_id)) byOrder.set(t.purchase_id,[]);
    byOrder.get(t.purchase_id).push(t);
  }
  const channels=new Map(),archive=[],flags=[],proofs=new Map(),refs=new Map(),passes=new Map();
  let missingTickets=0,failedEmails=0,free=0,paid=0;
  const feeMap=new Map(prices.map(c=>[c.id,c.service_fee==null?220:Number(c.service_fee)]));
  for(const p of orders){
    const event=names.get(p.event_id)||p.event_id;
    if(p.status==='event_pass') {
      const type=p.added_by||'Pass';
      passes.set(type,(passes.get(type)||0)+Number(p.quantity||1));
    }
    if(p.status==='under_review' || p.status==='completed'){
      for(const [m,v] of [[proofs,p.proof_digest],[refs,p.transaction_ref?.trim().toLowerCase()]]){
        if(v) m.set(v,(m.get(v)||0)+1);
      }
    }
    if(p.status!=='completed') continue;
    const items=byOrder.get(p.id)||[];
    const feePerUnit=feeMap.get(p.category_id)??220;
    const values=electronic(p,items,feePerUnit);
    if(legacy(p)){
      archive.push({event,ref:(p.lemon_order_id||p.id).split('|')[0],type:p.added_by==='onspot_physical'?'Paper':'Electronic',...values});
      continue;
    }
    const source=p.added_by==='pr_comp'?'Complimentary':!values.gross?'Free':p.added_by==='direct_transfer'?'Bank / wallet':p.added_by?'Manual sale':'WhatsApp';
    const key=JSON.stringify([p.event_id,source]);
    if(!channels.has(key)) channels.set(key,{event,source,orders:0,qty:0,gross:0,ticketSales:0,serviceFees:0,net:0,voided:0,voidValue:0,entered:0,unscanned:0});
    const row=channels.get(key);
    for(const k of Object.keys(values)) row[k]+=values[k];
    row.orders++;
    row.qty+=Number(p.quantity||1);
    if(values.gross) paid+=items.length-values.voided;
    else free+=items.length-values.voided;
    if(items.length<Number(p.quantity||1)) missingTickets++;
    if(p.email_status==='failed') failedEmails++;
  }
  for(const p of orders.filter(p=>p.status==='under_review')){
    const reasons=[];
    if(proofs.get(p.proof_digest)>1) reasons.push('Repeated screenshot');
    if(refs.get(p.transaction_ref?.trim().toLowerCase())>1) reasons.push('Repeated reference');
    if(p.late_submission) reasons.push('Late payment');
    if(!p.proof_digest) reasons.push('Older proof without image check');
    if(reasons.length) flags.push({ref:p.transfer_ref||p.id.slice(-10),reasons});
  }
  const sellers=new Map(),batchMap=new Map(batches.map(b=>[b.id,b])),priceMap=new Map(prices.map(c=>[c.id,c.price]));
  function seller(id,value){
    const name=(value||'').trim(),key=JSON.stringify([id,name]);
    if(!sellers.has(key)) sellers.set(key,{eventId:id,event:names.get(id)||id,seller:name,active:0,paid:0,other:0,entered:0,expected:0,received:0,estimated:0,unknown:0});
    return sellers.get(key);
  }
  for(const t of paper.filter(t=>t.status==='active')){
    const batch=batchMap.get(t.batch_id);
    const row=seller(t.event_id,t.assigned_to?.trim()||batch?.assigned_to);
    row.active++;
    if(t.scanned) row.entered++;
    if(!batch){row.unknown++;continue}
    if((batch.batch_tag||'paid')!=='paid'){row.other++;continue}
    row.paid++;
    const price=t.activation_price??priceMap.get(t.seat_category_id);
    if(price==null){row.unknown++;continue}
    if(t.activation_price==null) row.estimated++;
    row.expected+=Number(price);
  }
  for(const r of receipts) seller(r.event_id,r.seller).received+=Number(r.amount);
  const distributors=[...sellers.values()].map(r=>({...r,balance:r.expected-r.received}));
  const closing=[...channels.values()];
  const active=totals(distributors,'active'),scanned=totals(distributors,'entered');
  const nowPkt = new Date(Date.now() + 5 * 3600000);
  const todayPkt = nowPkt.toISOString().slice(0, 10);
  const cutoff7d = new Date(Date.now() + 5 * 3600000 - 6 * 86400000).toISOString().slice(0, 10);
  const cutoffMs = range === 'today' ? Date.parse(todayPkt + 'T00:00:00+05:00') : range === '7d' ? Date.parse(cutoff7d + 'T00:00:00+05:00') : 0;

  const funnelByEvent=new Map();
  for(const e of events) funnelByEvent.set(e.id,{eventId:e.id,event:e.name,views:0,selects:0,checkouts:0,proofs:0,completed:0});
  for(const f of funnel){
    if(range==='today' && f.day!==todayPkt) continue;
    if(range==='7d' && String(f.day||'')<cutoff7d) continue;
    const row=funnelByEvent.get(f.event_id);
    if(!row) continue;
    row.views+=Number(f.views||0);
    row.selects+=Number(f.selects||0);
    row.checkouts+=Number(f.checkouts||0);
    row.proofs+=Number(f.proofs||0);
  }
  for(const p of orders){
    if(p.status!=='completed'||legacy(p)) continue;
    if(cutoffMs && p.created_at && Date.parse(p.created_at)<cutoffMs) continue;
    const row=funnelByEvent.get(p.event_id);
    if(row) row.completed++;
  }
  const funnelRows=[...funnelByEvent.values()].map(r=>({...r,abandoned:Math.max(0,r.checkouts-r.proofs),rate:r.views?Math.round((r.completed/r.views)*1000)/10:0}));
  const bySourceMap=new Map();
  const ensureSource=key=>{
    if(!bySourceMap.has(key)) bySourceMap.set(key,{source:key,views:0,selects:0,checkouts:0,proofs:0,orders:0,revenue:0});
    return bySourceMap.get(key);
  };
  for(const s of sources){
    if(range==='today' && s.day!==todayPkt) continue;
    if(range==='7d' && String(s.day||'')<cutoff7d) continue;
    const r=ensureSource(String(s.source||'direct'));
    r.views+=Number(s.views||0);r.selects+=Number(s.selects||0);r.checkouts+=Number(s.checkouts||0);r.proofs+=Number(s.proofs||0);
  }
  for(const p of orders){
    if(p.status!=='completed'||legacy(p)) continue;
    if(cutoffMs && p.created_at && Date.parse(p.created_at)<cutoffMs) continue;
    const r=ensureSource(String(p.utm_source||'direct'));
    r.orders++;
    r.revenue+=Number(p.total_amount||0);
  }
  const bySource=[...bySourceMap.values()].sort((a,b)=>(b.revenue-a.revenue)||(b.views-a.views));
  const totalViews=totals(funnelRows,'views'),totalCompleted=totals(funnelRows,'completed'),totalCheckouts=totals(funnelRows,'checkouts'),totalProofs=totals(funnelRows,'proofs');
  return {eventsList:events,closing,archive,distributors,receipts:receipts.map(r=>({...r,event:names.get(r.event_id)})),
    analytics:{range,views:totalViews,selects:totals(funnelRows,'selects'),checkouts:totalCheckouts,proofs:totalProofs,abandoned:Math.max(0,totalCheckouts-totalProofs),completed:totalCompleted,conversionRate:totalViews?Math.round((totalCompleted/totalViews)*1000)/10:0,byEvent:funnelRows,bySource},
    flags,missingTickets,failedEmails,awaitingReview:orders.filter(p=>p.status==='under_review').length,
    waiting:orders.filter(p=>['correction_requested','awaiting_transfer'].includes(p.status)).length,
    whatsapp:orders.filter(p=>p.status==='whatsapp_pending').length,
    totalRevenue:totals(closing,'gross'),netTicketSales:totals(closing,'ticketSales'),netServiceFees:totals(closing,'serviceFees'),voidedRevenue:totals(closing,'voidValue'),netRevenue:totals(closing,'net'),
    scannedTickets:totals(closing,'entered'),remainingTickets:totals(closing,'unscanned'),voidedTickets:totals(closing,'voided'),
    paid,free,eventPasses:[...passes].map(([name,count])=>({name,count})),
    physicalTickets:{total:paper.length,active,scanned,remaining:active-scanned,inactive:paper.filter(t=>t.status==='inactive').length,
      voided:paper.filter(t=>t.status==='void').length,expected:totals(distributors,'expected'),received:totals(distributors,'received'),
      balance:totals(distributors,'balance'),estimated:totals(distributors,'estimated'),unknown:totals(distributors,'unknown')}};
}

async function report(eventId, range = 'all') {
  async function rows(table,columns,filter=true,orderCol='id'){
    const out=[];
    for(let start=0;;start+=500){
      let q=db.from(table).select(columns).order(orderCol);
      if(filter&&eventId) q=q.eq('event_id',eventId);
      const {data,error}=await q.range(start,start+499);
      if(error) throw error;
      out.push(...data);
      if(data.length<500) return out;
    }
  }
  const data=await Promise.all([
    rows('events','id,name,date,end_time,is_active',false),
    rows('purchases','id,event_id,category_id,quantity,fee_per_person,total_amount,added_by,status,transaction_ref,proof_digest,late_submission,transfer_ref,email_status,lemon_order_id,created_at,utm_source'),
    rows('tickets','id,event_id,purchase_id,voided,scanned'),
    rows('physical_tickets','id,event_id,batch_id,seat_category_id,status,scanned,assigned_to,activation_price'),
    rows('physical_ticket_batches','id,event_id,batch_tag,assigned_to'),
    rows('seat_categories','id,event_id,price,service_fee'),rows('ft_collections','id,event_id,seller,amount,reference,actor,created_at'),
    rows('ft_event_funnel','event_id,day,views,selects,checkouts,proofs',true,'day').catch(()=>[]),
    rows('ft_event_sources','event_id,day,source,views,selects,checkouts,proofs',true,'day').catch(()=>[])
  ]);
  const sources = data.pop();
  return summarize(...data, range, sources);
}
function closingPdf(res,d,eventId,json=false){
  const doc=new PDFDocument({size:'A4',margin:42});
  if(json){
    const chunks=[];
    doc.on('data',chunk=>chunks.push(chunk));
    doc.on('end',()=>res.json({pdf:Buffer.concat(chunks).toString('base64')}));
    doc.on('error',()=>res.sendStatus(500));
  }else{
    res.attachment('FT-closing.pdf').type('application/pdf');
    doc.pipe(res);
  }
  function line(str,size=11,color='#28354a'){
    doc.fontSize(size);
    if(doc.y+doc.heightOfString(str)>780) doc.addPage();
    doc.fillColor(color).text(str).moveDown(.45);
  }
  line('FAISALABAD TIMES     /     EVENT CLOSE',13,'#946019');
  line(d.eventsList.find(e=>e.id===eventId)?.name||'All events',21);
  line(new Date().toLocaleString('en-GB',{timeZone:'Asia/Karachi'})+' PKT');
  line('E-ticket sales (PKR)',16);
  line('Booked '+d.totalRevenue+'     Voided '+d.voidedRevenue+'     Net '+d.netRevenue);
  for(const r of d.closing) line([r.event,r.source,r.orders+' orders',r.entered+' entered','Net '+r.net].join('   /   '));
  line('Physical distribution (PKR)',16);
  const p=d.physicalTickets;
  line('Expected '+p.expected+'     Received '+p.received+'     Balance '+p.balance);
  line(p.estimated+' priced at current rates. '+p.unknown+' missing price or batch. Activation is not a receipt.');
  for(const r of d.distributors) line([r.event,r.seller||'Unassigned',r.active+' active',r.expected+' expected',r.received+' received',r.balance+' due'].join('   /   '));
  line('Attendance',16);
  line('Electronic '+d.scannedTickets+'     Paper '+p.scanned+'     Complimentary and free e-tickets issued '+d.free);
  line('Voids adjust recorded sales. Refund transfers are not tracked. Archived invoices are excluded.');
  if(d.archive.length) line('Historical invoices: '+d.archive.length+' | Net PKR '+totals(d.archive,'net'));
  doc.end();
}
module.exports={summarize,report,closingPdf,electronic,legacy};
