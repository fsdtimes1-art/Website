// Advisory signals only. The input is the existing event-filtered admin list.
module.exports = function riskSignals(orders) {
  const groups = new Map()
  const signals = new Map()
  const email = p => String(p.buyer_email || '').trim().toLowerCase()
  for (const p of orders) {
    if (!p.managed_checkout || Number(p.total_amount)<=0) continue
    const phone = String(p.buyer_phone || '').replace(/\D/g,'').replace(/^923/,'03')
    for (const key of [email(p) && 'email:'+email(p),phone.length>=10 && 'phone:'+phone]) {
      if (!key) continue
      if (!groups.has(key)) groups.set(key,[])
      groups.get(key).push(p)
    }
  }
  for (const [key,group] of groups) {
    if (group.length<3) continue
    const sorted = group.filter(p=>Number.isFinite(Date.parse(p.created_at)))
      .sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at))
    let start=0, rejected=0
    const emails=new Set()
    for (const [i,p] of sorted.entries()) {
      while (Date.parse(p.created_at)-Date.parse(sorted[start].created_at)>600000) start++
      if (email(p)) emails.add(email(p))
      const flags=signals.get(p.id)||new Set()
      if (i-start>=2) flags.add('3+ orders in 10 minutes from the same contact')
      if (rejected>=2) flags.add('Contact has at least two earlier rejected orders')
      if (key.startsWith('phone:') && emails.size>=3) flags.add('One phone linked to 3+ email addresses')
      if (p.status==='rejected') rejected++
      if (flags.size) signals.set(p.id,flags)
    }
  }
  return p=>[...(signals.get(p.id)||[])]
}
