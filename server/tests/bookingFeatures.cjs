const assert=require('node:assert/strict')
const {quote,offer,validate}=require('../services/pricing')
const links=require('../services/eventLinks')
async function main(){
  const {extractProof}=await import('../../admin/src/lib/proofText.mjs')
  const {earlySubtotal}=await import('../../client/src/lib/pricing.js')
  const e={early_percent:20,early_limit:5,early_until:'2099-01-02T00:00:00Z'}
  const c={price:1500,early_used:4}
  assert.deepEqual(quote(c,3,e),{units:1,saving:300,subtotal:4200})
  assert.deepEqual(quote(c,3,e),earlySubtotal({...c,early_offer:offer(c,e)},3))
  assert.equal(quote(c,1,e,Date.parse(e.early_until)).subtotal,1500)
  assert.equal(quote({...c,early_used:5},1,e).saving,0)
  assert.equal(quote(c,2,{early_percent:100,early_until:e.early_until}).subtotal,0)
  assert.ok(validate({early_percent:20}))
  assert.ok(validate({early_percent:105,early_limit:1}))
  assert.deepEqual(extractProof('Amount: PKR 1,230.45\nTransaction ID: 000ABC1\nBalance: PKR 9999'),{amount:1230.45,ref:'000ABC1'})
  assert.deepEqual(extractProof('PKR 3\nPKR 5\nTID: 123\nTID: 456'),{amount:null,ref:null})
  const ev={name:'Arts & Music',venue:'Hall 2, FSD',date:'2027-02-01T19:00:00+05:00',buyer_email:'private'}
  const l=links(ev)
  assert.equal(new URL(l.maps).searchParams.get('query'),ev.venue)
  assert.equal(new URL(l.calendar).searchParams.get('dates'),'20270201T140000Z/20270201T160000Z')
  assert.ok(!l.calendar.includes('private'))
  console.log('Early bird, OCR and event link tests passed')
}
main().catch(e=>{console.error(e);process.exitCode=1})
