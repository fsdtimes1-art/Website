// Include only public event details, never booking references or attendee data.
function eventLinks(event){
  const links={}
  const venue=event?.venue?.trim()
  if(venue)links.maps='https://www.google.com/maps/search/?'+new URLSearchParams({api:'1',query:venue})
  const start=Date.parse(event?.date),end=Date.parse(event?.end_time)
  if(Number.isFinite(start)){
    const stamp=ms=>new Date(ms).toISOString().replace(/[-:]/g,'').split('.')[0]+'Z'
    links.calendar='https://calendar.google.com/calendar/render?'+new URLSearchParams({
      action:'TEMPLATE',text:event.name,location:venue||'',ctz:'Asia/Karachi',
      dates:stamp(start)+'/'+stamp(end>start?end:start+7200000)
    })
  }
  return links
}
module.exports=eventLinks
