function activePhase(category, now = Date.now()) {
  const phases = Array.isArray(category?.price_phases) ? category.price_phases : [];
  const valid = phases
    .filter(p => p && Number(p.price) >= 0 && (!p.until || Date.parse(p.until) > now))
    .sort((a, b) => (a.until ? Date.parse(a.until) : Infinity) - (b.until ? Date.parse(b.until) : Infinity));
  return valid[0] || null;
}

// Checkout quantities and limits count people. Prices and price phases cover one package.
function packageSize(c){return Number(c.people_per_package??1)}
function personFee(c){return Math.round((Number(c.service_fee??220)-Number(c.fee_discount??0))*100)/100}
function packageFields(c){
  return {people_per_package:packageSize(c),fee_discount:Number(c.fee_discount??0)}
}
function quote(category,quantity,event=category.events,now=Date.now()){
  const phase=activePhase(category,now)
  const price=phase?Number(phase.price):Number(category.price)
  const active=price>0 && event?.early_percent>0 && (!event.early_until||Date.parse(event.early_until)>now)
  const available=active?Math.max(0,event.early_limit==null?quantity:event.early_limit-Number(category.early_used||0)):0
  const units=Math.min(quantity,available)
  const size=packageSize(category)
  const saving=size===1 ? units*Math.round(price*Number(event?.early_percent||0)+1e-8)/100
    : Math.round(price*Number(event?.early_percent||0)*units/size+1e-8)/100
  const subtotal=Math.round((price*(quantity/size)-saving)*100)/100
  return {units,saving,subtotal,...(phase?{phase}:{})}
}
function offer(c,event,now=Date.now()){
  const {units,subtotal,phase}=quote(c,packageSize(c),event,now)
  if (units) return {price:subtotal,base_price:Number(phase?.price??c.price),percent:Number(event.early_percent),remaining:event.early_limit==null?null:event.early_limit-Number(c.early_used||0),until:event.early_until}
  if (phase) return {price:Number(phase.price),remaining:null,until:phase.until||null,label:phase.label||'Current Phase'}
  return null
}
function validate(body){
  for(const c of body.categories||[]){
    const size=packageSize(c),fee=Number(c.service_fee??220),discount=Number(c.fee_discount??0)
    if(!Number.isInteger(size)||size<1||size>Math.min(50,Number(body.max_tickets_per_order||10))||
       !Number.isInteger(Number(c.total_seats))||Number(c.total_seats)<size)
      return 'People per package must fit the event ticket limit and category capacity.'
    if(!Number.isFinite(fee)||fee<0||!Number.isInteger(discount)||discount<0||discount>fee)
      return 'Fee discount must be a whole PKR amount between zero and the service fee.'
  }
  const pct=Number(body.early_percent||0)
  if(!Number.isInteger(pct)||pct<0||pct>100)return 'Enter an early bird percentage between 0 and 100.'
  if(!pct)return
  if(!body.early_limit&&!body.early_until)return 'Set a ticket limit or end time.'
  if(body.early_limit!=null&&(!Number.isInteger(body.early_limit)||body.early_limit<1||body.early_limit>1000000))return 'Invalid early bird limit.'
  if(body.early_until&&(!Number.isFinite(Date.parse(body.early_until))||Date.parse(body.early_until)>Date.parse(body.date)))return 'Early bird must end by event start.'
}
module.exports={quote,offer,validate,packageSize,personFee,packageFields}
