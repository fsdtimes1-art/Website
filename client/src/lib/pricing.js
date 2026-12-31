export function activeOffer(c){
  const o=c?.early_offer
  return o&&(!o.until||Date.parse(o.until)>Date.now())?o:null
}
export function ticketPrice(c){
  return Number(activeOffer(c)?.price??c.price)
}
export const peoplePerPackage=c=>Number(c?.people_per_package||1)
export const feePerPerson=c=>Math.round((Number(c?.service_fee??220)-Number(c?.fee_discount||0))*100)/100
export function earlySubtotal(c,qty){
  const o=activeOffer(c)
  const size=peoplePerPackage(c)
  const units=o?.percent?Math.min(qty,o.remaining??qty):0
  const price=Number(o?.base_price??o?.price??c.price)
  const saving=size===1 ? units*Math.round(price*Number(o?.percent||0)+1e-8)/100
    : Math.round(price*Number(o?.percent||0)*units/size+1e-8)/100
  return {units,saving,subtotal:Math.round((price*(qty/size)-saving)*100)/100}
}
export function lowestPrice(event){
  const cats=event.seat_categories||[]
  const available=cats.filter(c=>Number(c.total_seats)-Number(c.sold_seats||0)>=peoplePerPackage(c))
  return cats.length?Math.min(...(available.length?available:cats).map(ticketPrice)):null
}
