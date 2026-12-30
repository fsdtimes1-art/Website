const router = require('express').Router()
const db = require('../lib/supabase')
const {requireAdmin} = require('../lib/auth')

function endpoint(fn) {
  return [requireAdmin, async (req,res) => {
    try { await fn(req,res) }
    catch { res.status(503).json({error:'Order operations unavailable. Check the admin operations migration and retry.'}) }
  }]
}
function rows({data,error}) {
  if (error) throw error
  return data
}
const noteFields = 'id,actor,body,kind,created_at'
router.get('/purchases/:id/notes', ...endpoint(async(req,res)=>{
  res.json(rows(await db.from('ft_order_notes').select(noteFields).eq('purchase_id',req.params.id)
    .order('created_at',{ascending:false}).limit(100)))
}))
router.post('/purchases/:id/notes', ...endpoint(async(req,res)=>{
  const body=String(req.body?.body || '').trim()
  if(!body || body.length>1000) return res.status(400).json({error:'Enter a note of 1–1000 characters.'})
  res.json(rows(await db.from('ft_order_notes').insert({
    purchase_id:req.params.id,actor:req.adminAccount,body,kind:'note'
  }).select(noteFields).single()))
}))
router.post('/purchases/:id/undo-approval', ...endpoint(async(req,res)=>{
  const reason=String(req.body?.reason || '').trim()
  if(reason.length<5 || reason.length>1000 || !Number.isFinite(Date.parse(req.body?.reviewedAt)))
    return res.status(400).json({error:'Enter a reason and refresh the order before retrying.'})
  const ok=rows(await db.rpc('ft_undo_approval',{
    p_id:req.params.id,p_actor:req.adminAccount,p_reason:reason,p_reviewed:req.body.reviewedAt
  }))
  if(!ok) return res.status(409).json({error:'Order changed or ineligible. Check scans, voids, refunds and venue handover.'})
  res.json({ok:true})
}))

const tasks=['tickets','bank','queue','scanner','staff','backup']
router.get('/events/:id/checklist', ...endpoint(async(req,res)=>{
  res.json(rows(await db.from('ft_event_checks').select('item,done,actor,updated_at').eq('event_id',req.params.id)))
}))
router.put('/events/:id/checklist', ...endpoint(async(req,res)=>{
  const {item,done}=req.body || {}
  if(!tasks.includes(item) || typeof done!=='boolean') return res.status(400).json({error:'Invalid checklist item'})
  const event_id=req.params.id
  res.json(rows(await db.from('ft_event_checks').upsert({
    id:event_id+':'+item,event_id,item,done,actor:req.adminAccount,updated_at:new Date().toISOString()
  },{onConflict:'id'}).select('item,done,actor,updated_at').single()))
}))

router.get('/purchases/:id/history', ...endpoint(async(req,res)=>{
  const p=rows(await db.from('purchases').select('buyer_email,buyer_phone').eq('id',req.params.id).maybeSingle())
  if(!p) return res.status(404).json({error:'Order not found'})
  const field=p.buyer_email?.trim()?'buyer_email':'buyer_phone'
  if(!p[field]?.trim()) return res.json({field,orders:[]})
  const data=rows(await db.from('purchases').select('id,transfer_ref,status,created_at,total_amount,quantity,events(name),tickets(scanned,voided)')
    .eq(field,p[field]).neq('status','event_pass').or('added_by.is.null,added_by.neq.onspot_physical')
    .order('created_at',{ascending:false}).limit(50))
  res.json({field,orders:data.map(o=>({
    id:o.id,ref:o.transfer_ref||o.id.slice(-8),event:o.events?.name,date:o.created_at,status:o.status,
    amount:o.total_amount,qty:o.quantity,entered:(o.tickets||[]).filter(t=>t.scanned&&!t.voided).length
  }))})
}))
module.exports=router
