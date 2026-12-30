// Only labelled values are candidates. Do not guess from phone numbers or balances.
export function extractProof(text){
  const refs=new Set(),amounts=new Set()
  const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  for(let i=0;i<lines.length;i++){
    const line=lines[i]
    const label=/\b(?:transaction\s*(?:id|ref(?:erence)?|no\.?|number)|txn\s*(?:id|no\.?)|reference(?:\s*(?:id|no\.?|number))?|trx\s*(?:id|no\.?)|tid|rrn)\s*[:.#-]?\s*/i
    const ref=line.match(label)
    if(ref){
      const value=line.slice(ref.index+ref[0].length).trim()||lines[i+1]||''
      const candidate=value.match(/^[a-z0-9][a-z0-9_-]{2,60}\b/i)?.[0]
      if(candidate&&/\d/.test(candidate))refs.add(candidate.toUpperCase())
    }
    if(/balance|fees?|charges?|tax|limit|cashback/i.test(line))continue
    const amount=line.match(/^(?:(?:total\s+)?(?:amount(?:\s+(?:sent|paid|transferred))?|sent|paid|transferred|total)\s*[:\-]?\s*(?:PKR|Rs\.?)?|(?:PKR|Rs\.?))\s*[:\-]?\s*/i)
    if(amount){
      const value=(line.slice(amount[0].length)||lines[i+1]||'').replace(/^(?:PKR|Rs\.?)\s*/i,'').trim()
      const match=value.match(/^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*(?:PKR|Rs\.?))?$/i)
      if(match)amounts.add(Number(match[1].replaceAll(',','')+'.'+(match[2]||'0')))
    }
  }
  return {ref:refs.size===1?[...refs][0]:null,amount:amounts.size===1?[...amounts][0]:null}
}
