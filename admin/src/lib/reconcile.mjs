import Papa from 'papaparse'

const refKey = value => String(value ?? '').trim().toUpperCase()
const header = name => name.toLowerCase().replace(/[^a-z0-9]/g,'')
function paisa(value){
  const match=/^(?:PKR\s*)?(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/i.exec(String(value??'').trim())
  if(!match)return null
  const n=Number(match[1].replaceAll(',',''))*100+Number((match[2]||'').padEnd(2,'0'))
  return Number.isSafeInteger(n)&&n>0?n:null
}

export function parseStatement(text){
  const {data,errors}=Papa.parse(text,{delimiter:',',skipEmptyLines:'greedy',preview:5002})
  if(errors.length||data.length<2||data.length>5001)throw Error('Use a comma-separated file with headers and 1 to 5,000 credits.')
  const columns=data.shift().map(header)
  const column=names=>{
    const indices=columns.flatMap((name,i)=>names.includes(name)?[i]:[])
    if(indices.length!==1)throw Error('Provide one Reference and one Credit column. Use the credits-only template.')
    return indices[0]
  }
  const ref=column(['reference','transactionreference','transactionref','transactionid','transactionno','tid','ref','refno','rrn'])
  const amount=column(['credit','creditamount','creditpkr','creditamountpkr','amount','amountpkr'])
  if(!columns[amount].startsWith('credit')&&columns.some(c=>/debit|type|drcr/.test(c)))throw Error('Mixed statements need a separate Credit column.')
  const rows=data.map((row,i)=>{
    if(row.length!==columns.length)throw Error('Check the column count on record '+(i+1))
    const key=refKey(row[ref])
    if(!key||key.length>120||/[\x00-\x1f]/.test(key))throw Error('Check reference on record '+(i+1))
    return {key,credit:paisa(row[amount]),record:i+1}
  })
  return rows
}

export function reconcile(rows,orders){
  const groups=new Map()
  function group(key){
    if(!groups.has(key))groups.set(key,{key,credits:[],claims:[]})
    return groups.get(key)
  }
  for(const row of rows)group(row.key).credits.push(row)
  for(const p of orders){
    const key=refKey(p.transaction_ref)
    if(key&&['under_review','completed','correction_requested'].includes(p.status)){
      group(key).claims.push({manualReview:p.risk_signals?.length || p.tickets?.some(t=>t.ft_suspended),duplicateImage:p.duplicate_image,duplicateRef:p.duplicate_tx_ref_warning,id:p.id,order:p.transfer_ref||p.id.slice(-10).toUpperCase(),event:p.events?.name,status:p.status,due:paisa(p.total_amount)})
    }
  }
  return [...groups.values()].map(({key,credits,claims})=>{
    const flags=[]
    if(credits.length>1)flags.push('Repeated bank reference')
    if(claims.some(c=>c.manualReview))flags.push('Manual review required')
    if(claims.some(c=>c.duplicateImage))flags.push('Repeated proof image')
    if(claims.length===1 && claims[0].duplicateRef)flags.push('Repeated transaction reference')
    if(claims.length>1)flags.push('Multiple orders')
    if(credits.some(r=>!r.credit))flags.push('Invalid credit')
    if(!credits.length)flags.push('Outside file')
    if(!claims.length)flags.push('No order')
    if(credits.length===1&&credits[0].credit&&claims.some(p=>p.due!==credits[0].credit))flags.push('Amount mismatch')
    const state=flags.length?'exception':claims[0].status
    return {key,credits,claims,state,label:flags.join(' / ')||({completed:'Already approved',under_review:'Matched · review proof',correction_requested:'Correction pending'})[state]}
  })
}
