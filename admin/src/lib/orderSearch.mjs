// Order references are frequently copied from email, WhatsApp and PDF text.
export function ftReference(text) {
  const key=String(text||'').trim().replace(/^#\s*/,'').replace(/[\s\u200b\u2010-\u2015\u2212-]/g,'').toUpperCase()
  return /^FT[A-Z0-9]{3,}$/.test(key)?key:''
}
export function matchesFT(order,key) {
  if(!key)return false
  const ref=ftReference(order.transfer_ref)
  return ref ? ref.includes(key) : key.length>=8 && order.id.toUpperCase().replaceAll('-','').endsWith(key.slice(2))
}
