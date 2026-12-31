const assert=require('node:assert/strict')
const crypto=require('node:crypto')
Object.assign(process.env,{TEST_MODE:'true',MAIL_CAPTURE:'true',NODE_ENV:'production',ADMIN_TOTP_SECRETS:'',
  ADMIN_SECRET_KEY:crypto.randomUUID(),ENABLE_LEGACY_GATEWAY:'false'})
const app=require('../index'),db=require('../lib/supabase')
const {quote,offer,validate}=require('../services/pricing')
const event={id:'e',name:'Group test',is_active:true,date:'2099-01-01',venue:'Test',direct_transfer_enabled:true,
  direct_transfer_method:'Bank',direct_transfer_account_title:'Test',direct_transfer_account_number:'Demo',max_tickets_per_order:10}
const cat={id:'c',event_id:'e',name:'Group',people_per_package:5,price:6000,fee_discount:20,service_fee:220,total_seats:100,sold_seats:0}
db._seed({events:[event],seat_categories:[cat]})
const server=app.listen(0,'127.0.0.1',async()=>{
 try{
  const {ftReference,matchesFT}=await import('../../admin/src/lib/orderSearch.mjs')
  const {earlySubtotal,feePerPerson}=await import('../../client/src/lib/pricing.js')
  assert.equal(feePerPerson(cat),200)
  assert.ok(validate({categories:[{...cat,fee_discount:221}]}))
  for(const qty of [5,10])for(const limit of [0,2,5,10]){
    const ev={early_percent:20,early_limit:limit}
    const c={...cat,price_phases:[{price:5500}]}
    const q=quote(c,qty,ev)
    assert.equal(q.subtotal,5500*qty/5-220*Math.min(limit,qty))
    assert.equal(earlySubtotal({...c,early_offer:offer(c,ev)},qty).subtotal,q.subtotal)
  }
  let token=''
  async function api(path,body,expected=200){
    const form=body instanceof FormData
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{method:body?'POST':'GET',
      headers:{...(!form&&{'Content-Type':'application/json'}),...(token&&{Authorization:'Bearer '+token})},
      body:form?body:JSON.stringify(body)})
    const data=await r.json()
    assert.equal(r.status,expected,path+' '+(data.error||''))
    return data
  }
  const reserve='payments/direct-transfer/reserve'
  const order={buyerEmail:'group@example.com',buyerName:'Guest',eventId:'e',categoryId:'c',ticketNames:['Guest','B','C','D','E'],quantity:5}
  await api(reserve,{...order,quantity:1,ticketNames:['Guest']},400)
  await api(reserve,{...order,expectedFee:1100},409)
  const hold=await api(reserve,{...order,expectedSubtotal:6000,expectedFee:1000},201)
  assert.equal(hold.totalAmount,7000)
  assert.equal(db._db.seat_categories[0].sold_seats,5)
  for(const input of [hold.transferRef,' #'+hold.transferRef.toLowerCase().replace('-',' – '),hold.transferRef.replace('-','')]){
    assert.ok(matchesFT(db._db.purchases[0],ftReference(input)))
  }
  const fd=new FormData()
  fd.append('accessToken',hold.accessToken)
  fd.append('transactionRef','test-package-1')
  const png=await require('sharp')({create:{width:12,height:12,channels:3,background:'#123456'}}).png().toBuffer()
  fd.append('screenshot',new Blob([png],{type:'image/png'}),'test.png')
  await api('payments/direct-transfer/'+hold.purchaseId+'/proof',fd)
  token=(await api('admin/login',{key:process.env.ADMIN_SECRET_KEY})).sessionToken
  const confirmed=await api('admin/purchases/'+hold.purchaseId+'/review',{action:'approve',bankChecked:true})
  assert.equal(new Set(confirmed.tickets.map(t=>t.qr_code)).size,5)
  assert.deepEqual(confirmed.tickets.map(t=>t.buyer_name),order.ticketNames)
  assert.equal(db._db.purchases[0].email_status,'sent')
  db._db.seat_categories[0].fee_discount=0
  const sale=(await api('admin/purchases'))[0]
  assert.equal(sale.netServiceFee,1000)
  assert.equal(sale.netTicketSales,6000)
  const wa=await api('payments/create-whatsapp-order',{...order,quantity:10,ticketNames:[...order.ticketNames,...order.ticketNames]})
  assert.equal(wa.totalAmount,14200)
  const manual=await api('admin/purchases/manual',{...order,sendEmail:false},201)
  assert.equal(manual.tickets.length,5)
  assert.equal(manual.total_amount,7100)
  console.log('Group booking, QR issuance, fee snapshot and FT search passed')
 }catch(e){console.error(e.stack);process.exitCode=1}finally{server.close()}
})
