const assert=require('node:assert/strict')
const crypto=require('node:crypto')
Object.assign(process.env,{TEST_MODE:'true',MAIL_CAPTURE:'true',NODE_ENV:'production',ADMIN_TOTP_SECRETS:'',
  ADMIN_SECRET_KEY:crypto.randomUUID(),SCANNER_SECRET_KEY:crypto.randomUUID(),ENABLE_LEGACY_GATEWAY:'false'})
const app=require('../index')
const db=require('../lib/supabase')
const reviewedAt=new Date().toISOString()
const order={id:'one',event_id:'e',managed_checkout:true,added_by:'direct_transfer',buyer_email:'buyer@example.com',
  status:'completed',total_amount:100,quantity:1,transaction_ref:'ref',proof_storage_path:'fixture',proof_submitted_at:reviewedAt,reviewed_at:reviewedAt,created_at:reviewedAt}
db._seed({events:[{id:'e',name:'Demo'}],tickets:[{id:'t',purchase_id:'one',qr_code:'old'}],purchases:[
  order,...[1,2].map(i=>({...order,id:'prior'+i,created_at:new Date(Date.now()-60000*i).toISOString(),status:'rejected',transaction_ref:'prior'+i}))
]})
const server=app.listen(0,'127.0.0.1',async()=>{
 try{
  let token=''
  async function api(url,body,method=body?'POST':'GET',expected=200){
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/admin/'+url,{method,headers:{
      'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)})
    assert.equal(res.status,expected,url)
    return res.json()
  }
  const base='purchases/one/'
  token=(await api('login',{key:process.env.SCANNER_SECRET_KEY})).sessionToken
  for(const path of ['notes','history'])await api(base+path,undefined,'GET',403)
  await api(base+'undo-approval',{reason:'testing',reviewedAt},'POST',403)
  await api('events/e/checklist',undefined,'GET',403)
  token=(await api('login',{key:process.env.ADMIN_SECRET_KEY})).sessionToken
  const one=(await api('purchases')).find(p=>p.id==='one')
  assert.equal(one.risk_signals.length,2)
  await api(base+'notes',{body:'staff only'})
  assert.equal((await api(base+'notes'))[0].body,'staff only')
  assert.equal((await api(base+'history')).orders.length,3)
  await api('events/e/checklist',{item:'bank',done:true},'PUT')
  assert.equal((await api('events/e/checklist'))[0].done,true)
  await api('events/e/checklist',{item:'bank',done:false},'PUT')
  assert.equal((await api('events/e/checklist'))[0].done,false)
  const undo=()=>api(base+'undo-approval',{reviewedAt,reason:'Wrong bank credit'})
  await undo()
  assert.equal(db._db.tickets[0].voided,true)
  assert.notEqual(db._db.tickets[0].qr_code,'old')
  assert.equal(db._db.purchases[0].status,'under_review')
  assert.equal((await api(base+'notes'))[0].kind,'undo')
  await api(base+'undo-approval',{reviewedAt,reason:'Wrong bank credit'},'POST',409)
  console.log('Admin operations API checks passed')
 }catch(e){console.error(e.message);process.exitCode=1}finally{server.close()}
})
