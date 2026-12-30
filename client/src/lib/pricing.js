export function activeOffer(c){
  const o=c?.early_offer
  return o&&(!o.until||Date.parse(o.until)>Date.now())?o:null
}
export function ticketPrice(c){
  return Number(activeOffer(c)?.price??c.price)
}
export function earlySubtotal(c,qty){
  const o=activeOffer(c)
  const units=o?Math.min(qty,o.remaining??qty):0
  const saving=Math.round(units*(Number(c.price)-ticketPrice(c))*100)/100
  return {units,saving,subtotal:Math.round((Number(c.price)*qty-saving)*100)/100}
}
export function lowestPrice(event){
  const cats=event.seat_categories||[]
  const available=cats.filter(c=>Number(c.total_seats)>Number(c.sold_seats||0))
  return cats.length?Math.min(...(available.length?available:cats).map(ticketPrice)):null
}
