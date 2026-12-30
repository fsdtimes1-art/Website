const router=require('express').Router();
const crypto=require('crypto');
const db=require('../lib/supabase');
const {createRateLimiter}=require('../lib/rateLimit');
const {sendPortalLink}=require('../services/emailService');
const {generateTicketPDF}=require('../services/pdfService');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const limit=createRateLimiter({windowMs:600000,max:5,message:'Please wait before requesting another email.'});
const authLimit=createRateLimiter({windowMs:600000,max:60,message:'Too many portal requests. Please wait.'});
router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');next()});
router.post('/link',limit,async(req,res)=>{
  const email=String(req.body.email||'').trim().toLowerCase();
  if(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)||email.length>254) return res.status(400).json({error:'Enter one valid email address.'});
  try{
    const {data,error}=await db.from('purchases').select('id').eq('buyer_email',email).neq('status','event_pass').limit(1);
    if(error)throw error;
    if(data.length){
      const token=crypto.randomBytes(32).toString('hex');
      const row=await db.from('ft_portal').insert({digest:hash(token),email,expires_at:new Date(Date.now()+900000).toISOString()});
      if(row.error)throw row.error;
      const link=new URL('/my-tickets',process.env.CLIENT_URL||'http://localhost:5173');
      link.hash='access='+token;
      await sendPortalLink(email,link.href);
    }
  }catch{console.warn('Private ticket link unavailable');}
  res.json({message:'If there are bookings for this email, a private link will arrive shortly. It expires in 15 minutes.'});
});
router.use(authLimit,async(req,res,next)=>{
  try {
    const token=req.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if(token){
      const {data}=await db.from('ft_portal').select('email,expires_at').eq('digest',hash(token)).maybeSingle();
      if(data && Date.parse(data.expires_at)>Date.now()){
        req.owner=data.email;req.portalDigest=hash(token);return next();
      }
    }
  }catch{}
  res.status(401).json({error:'Request a fresh link to open your bookings.'});
});
router.delete('/',async(req,res)=>{
  const {error}=await db.from('ft_portal').delete().eq('digest',req.portalDigest);
  res.sendStatus(error?503:204);
});
router.get('/',async(req,res)=>{
  try{
    const {data,error}=await db.from('purchases').select('id,transfer_ref,status,quantity,total_amount,events(name,date,end_time,venue),tickets(id,voided,scanned,scanned_at,dynamic_qr,seat_number,buyer_name)')
      .eq('buyer_email',req.owner).neq('status','event_pass').order('created_at',{ascending:false}).limit(100);
    if(error)throw error;
    res.json(data.map(p=>({id:p.id,ref:p.transfer_ref||p.id.slice(-10).toUpperCase(),event:p.events?.name,date:p.events?.date,links:require('../services/eventLinks')(p.events),
      tickets:p.status==='completed'?p.tickets.filter(t=>!t.voided&&!t.scanned).map(t=>({id:t.id,seat:t.seat_number,buyerName:t.buyer_name,dynamic:Boolean(t.dynamic_qr)})):[],
      checkedIn:p.status==='completed'?p.tickets.filter(t=>!t.voided&&t.scanned).map(t=>({id:t.id,seat:t.seat_number,buyerName:t.buyer_name,scannedAt:t.scanned_at})):[],
      live:p.status==='completed'?p.tickets.filter(t=>t.dynamic_qr&&!t.scanned&&!t.voided).map(t=>({id:t.id,seat:t.seat_number})):[],
      status:p.status,quantity:p.quantity,amount:p.total_amount,available:p.status==='completed'?p.tickets.filter(t=>!t.voided&&!t.scanned).length:0})));
  }catch{res.sendStatus(503)}
});
router.post('/:id/live/:ticket',async(req,res)=>{
  try {
    const {data:p,error}=await db.from('purchases').select('id')
      .eq('id',req.params.id).eq('buyer_email',req.owner).eq('status','completed').maybeSingle();
    if(error||!p)return res.sendStatus(404);
    const code='FTL1.'+crypto.randomBytes(32).toString('hex');
    const expires=Date.now()+30000;
    const {data,error:err}=await db.from('tickets')
      .update({live_qr_hash:hash(code),live_qr_expires_at:new Date(expires).toISOString()})
      .eq('purchase_id',p.id).eq('id',req.params.ticket).eq('dynamic_qr',true)
      .eq('voided',false).eq('scanned',false).select('id').maybeSingle();
    if(err)throw err;
    if(!data)return res.sendStatus(409);
    const image=await require('qrcode').toDataURL(code,{margin:4,scale:8});
    res.json({image,ttl:Math.max(0,expires-Date.now())});
  }catch{res.sendStatus(503)}
});
router.get('/:id/pdf',async(req,res)=>{
  try{
    const {data:p,error}=await db.from('purchases').select('id,added_by,transfer_ref,events(*),seat_categories(*),tickets(*)')
      .eq('id',req.params.id).eq('buyer_email',req.owner).eq('status','completed').maybeSingle();
    if(error||!p)return res.sendStatus(404);
    const active=p.tickets.filter(t=>!t.voided&&!t.scanned);
    if(!active.length)return res.sendStatus(409);
    const pdf=await generateTicketPDF(active,p.events,p.seat_categories,{isPr:p.added_by==='pr_comp',orderReference:p.transfer_ref||p.id.slice(-8)});
    if(req.query.format==='json')return res.json({pdf:pdf.toString('base64')});
    res.attachment('FT-tickets.pdf').type('application/pdf').send(pdf);
  }catch{res.sendStatus(503)}
});
router.patch('/:id/tickets/:ticket/attendee',async(req,res)=>{
  try{
    const nextName=String(req.body?.buyerName||'').trim();
    if(!nextName||nextName.length>100)return res.status(400).json({error:'Enter a valid attendee name (up to 100 chars).'});
    const {data:p,error:pErr}=await db.from('purchases').select('id,events(date)').eq('id',req.params.id).eq('buyer_email',req.owner).eq('status','completed').maybeSingle();
    if(pErr||!p)return res.sendStatus(404);
    const evMs=p.events?.date?Date.parse(p.events.date):NaN;
    if(!Number.isNaN(evMs)&&evMs-Date.now()<4*3600000)return res.status(409).json({error:'Attendee name changes close 4 hours before the event.'});
    const {data:updated,error:uErr}=await db.from('tickets').update({buyer_name:nextName}).eq('purchase_id',p.id).eq('id',req.params.ticket).eq('voided',false).eq('scanned',false).select('id,seat_number,buyer_name').maybeSingle();
    if(uErr)throw uErr;
    if(!updated)return res.status(409).json({error:'Ticket already scanned or unavailable.'});
    db.from('ft_activity').insert({actor:req.owner,action:'portal_attendee_renamed',target_type:'ticket',target_id:updated.id,details:{buyerName:nextName}}).then(()=>{}).catch(()=>{});
    res.json({ok:true,ticket:updated});
  }catch{res.sendStatus(503)}
});
router.get('/:id/tickets/:ticket/png',async(req,res)=>{
  try{
    const {data:p,error}=await db.from('purchases').select('id').eq('id',req.params.id).eq('buyer_email',req.owner).eq('status','completed').maybeSingle();
    if(error||!p)return res.sendStatus(404);
    const {data:t,error:tErr}=await db.from('tickets').select('id,seat_number,qr_code,dynamic_qr,voided,scanned').eq('purchase_id',p.id).eq('id',req.params.ticket).maybeSingle();
    if(tErr||!t||t.voided||t.scanned||t.dynamic_qr||!t.qr_code)return res.sendStatus(409);
    const png=await require('qrcode').toBuffer(t.qr_code,{margin:4,scale:10,color:{dark:'#000000',light:'#FFFFFF'}});
    res.attachment(`FT-${String(t.seat_number||'ticket').replace(/[^a-zA-Z0-9_-]/g,'_')}.png`).type('image/png').send(png);
  }catch{res.sendStatus(503)}
});
module.exports=router;
