const assert = require('node:assert/strict')
const index = require('../services/paymentMatches')
const rows = [
  {id:'a',transaction_ref:' PAY1 ',proof_digest:'a1',status:'completed'},
  {id:'b',transaction_ref:'pay1',proof_digest:'a2',status:'under_review'},
  {id:'c',transaction_ref:'PAY2',proof_digest:'a1',status:'under_review'},
  {id:'d'}, {id:'e',transaction_ref:' '}
]
const lookup=index(rows)
assert.equal(lookup(rows[0]).payment_matches.length,2)
assert.equal(lookup(rows[1]).duplicate_tx_ref_warning,true)
assert.equal(lookup(rows[1]).duplicate_image,false)
assert.equal(lookup(rows[2]).duplicate_image,true)
assert.equal(lookup(rows[2]).duplicate_tx_ref_warning,false)
assert.equal(lookup(rows[3]).payment_matches.length,0)
assert.equal(JSON.stringify(lookup(rows[0])).includes('a1'),false)
console.log('Payment match checks passed')
