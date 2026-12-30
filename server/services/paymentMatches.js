const reference = row => String(row.transaction_ref || '').trim().toLowerCase()

// Index only the orders already loaded. Never return the image digest.
function paymentMatches(rows) {
  const refs = new Map()
  const images = new Map()
  function add(index, key, row) {
    if (!key) return
    if (!index.has(key)) index.set(key, [])
    index.get(key).push(row)
  }
  for (const row of rows) {
    add(refs, reference(row), row)
    add(images, row.proof_digest, row)
  }
  return row => {
    const byRef = refs.get(reference(row)) || []
    const byImage = images.get(row.proof_digest) || []
    const matches = new Map()
    for (const group of [byRef, byImage]) {
      for (const other of group.slice(0, 6)) {
        if (other.id === row.id) continue
        matches.set(other.id, {
          order: other.transfer_ref || other.id.slice(-8).toUpperCase(),
          status: other.status,
          event: other.events?.name,
          reference: !!reference(row) && reference(row) === reference(other),
          image: !!row.proof_digest && row.proof_digest === other.proof_digest
        })
      }
    }
    return {
      duplicate_tx_ref_warning: byRef.length > 1,
      duplicate_image: byImage.length > 1,
      payment_matches: [...matches.values()]
    }
  }
}
module.exports = paymentMatches
