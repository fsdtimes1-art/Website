import assert from 'node:assert/strict'
import {parseStatement,reconcile} from './reconcile.mjs'
const order={id:'demo',transaction_ref:' 001a ',status:'completed',total_amount:'1234.50'}
const rows=parseStatement('Reference,Credit\n001A,"1,234.50"\nother,30')
assert.equal(reconcile(rows,[order])[0].state,'completed')
assert.equal(reconcile(rows,[order])[1].label,'No order')
assert.equal(reconcile(rows,[{...order,status:'under_review'}])[0].state,'under_review')
assert.match(reconcile(rows,[order,order])[0].label,/Multiple orders/)
assert.match(reconcile(rows.concat(rows),[order])[0].label,/Repeated bank/)
assert.equal(reconcile(rows,[{...order,total_amount:1234.51}])[0].label,'Amount mismatch')
assert.equal(reconcile([],[order])[0].label,'Outside file')
assert.equal(reconcile(parseStatement('TID,Credit\n001a,-12'),[order])[0].label,'Invalid credit')
assert.throws(()=>parseStatement('Reference,Amount,Type\n001a,10,Debit'))
assert.throws(()=>parseStatement('Reference,Credit\n001a,1,000'))
console.log('Bank reconciliation checks passed')
for (const flag of ['duplicate_image','duplicate_tx_ref_warning']) {
  assert.equal(reconcile(rows,[{...order,status:'under_review',[flag]:true}])[0].state,'exception')
}
