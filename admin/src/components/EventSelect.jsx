import {useId,useState,useRef} from 'react'
import {Plus, Minus} from 'lucide-react'
import {isPastEvent} from '../lib/eventDates.mjs'

const dateFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Karachi',dateStyle:'medium'})

export default function EventSelect({events=[],value,onValue,byName=false,placeholder='Select event',...props}) {
  const [expanded,setExpanded]=useState(false)
  const panel=useId()
  const toggle=useRef(null)
  const now=Date.now()
  const active=[], past=[], hidden=[]
  for(const event of events||[]) {
    if(isPastEvent(event,now)) past.push(event)
    else if(event.is_active===false) hidden.push(event)
    else active.push(event)
  }
  const keyOf=event=>byName?event.name:event.id
  const current=active.some(event=>keyOf(event)===value)
  const selected=!current && [...past,...hidden].find(event=>keyOf(event)===value)
  const more=!props.disabled && !!(past.length || hidden.length)
  const label=past.length?'past events':'hidden events'
  function choose(next) {
    setExpanded(false)
    onValue(next)
  }
  function close() {
    setExpanded(false)
    toggle.current?.focus()
  }
  return <div className="event-select" onKeyDown={e=>{
    if(expanded && e.key==='Escape'){e.stopPropagation();close()}
  }}>
    <div className="event-select-row">
      <select aria-label="Select event" {...props} value={value} onChange={e=>choose(e.target.value)}>
        <option value="">{placeholder}</option>
        {active.map(event=><option key={event.id} value={keyOf(event)}>{event.name}</option>)}
        {selected && <option value={value}>{selected.name} ({isPastEvent(selected,now)?'Past':'Hidden'})</option>}
      </select>
      {more && <button ref={toggle} className="event-expand" type="button"
        aria-expanded={expanded} aria-controls={panel} aria-label={(expanded?'Hide ':'Show ')+label}
        title={(expanded?'Hide ':'Show ')+label} onClick={()=>setExpanded(open=>!open)}>
        {expanded?<Minus size={18}/>:<Plus size={18}/>}
      </button>}
    </div>
    {more && expanded && <div id={panel} className="event-archive">
      {[['Past events',past],['Hidden events',hidden]].map(([title,group])=>group.length>0 &&
        <section key={title} aria-label={title}>
          <strong>{title} ({group.length})</strong>
          {group.map(event=><button type="button" key={event.id} aria-pressed={value===keyOf(event)}
            onClick={()=>{close();choose(keyOf(event))}}>
            {event.name}
            {Number.isFinite(Date.parse(event.date)) && <time>{dateFormat.format(Date.parse(event.date))}</time>}
          </button>)}
        </section>
      )}
    </div>}
  </div>
}
