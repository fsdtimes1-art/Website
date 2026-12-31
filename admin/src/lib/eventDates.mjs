const pakistanDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Asia/Karachi', year:'numeric', month:'2-digit', day:'2-digit'
})

export function isPastEvent(event, now=Date.now()) {
  const end=Date.parse(event.end_time)
  if (Number.isFinite(end)) return end<=now
  const start=Date.parse(event.date)
  // A start time alone should not hide an event while its gates are still open.
  return Number.isFinite(start) && pakistanDate.format(start)<pakistanDate.format(now)
}

export function isCurrentEvent(event,now=Date.now()) {
  return event.is_active!==false && !isPastEvent(event,now)
}
