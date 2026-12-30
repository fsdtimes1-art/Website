import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, Search, Ticket, X } from 'lucide-react'
import { getAdminEvents } from '../lib/api'

export default function GlobalSearch({ onClose }) {
  const dialog = useRef(null)
  const input = useRef(null)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [events, setEvents] = useState([])
  const [status, setStatus] = useState('')
  const term = query.trim()

  function open() {
    setQuery('')
    dialog.current.showModal()
    input.current.focus()
    setStatus('Loading events…')
    getAdminEvents().then(rows => {
      setEvents(rows)
      setStatus('')
    }).catch(() => setStatus('Could not load events. Reopen search to retry.'))
  }
  useEffect(() => {
    function shortcut(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!dialog.current.open && !document.querySelector('dialog[open]')) open()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])

  function go(path, state) {
    dialog.current.close()
    onClose()
    navigate(path, { state })
  }
  const matches = events.filter(e => e.name?.toLowerCase().includes(term.toLowerCase()))
  return <>
    <button className="search-launch" onClick={open} title="Search (Ctrl+K)" aria-label="Global search">
      <Search size={17}/><span>Search</span><kbd>Ctrl K</kbd>
    </button>
    <dialog ref={dialog} className="search-dialog" aria-label="Global search">
      <form onSubmit={e => { e.preventDefault(); if (term) go('/purchases', { orderQuery: term }) }}>
        <Search size={20}/>
        <input ref={input} value={query} onChange={e=>setQuery(e.target.value)} aria-label="Search buyers, tickets or events" placeholder="Buyer, ticket, reference or event…" />
        <button type="button" aria-label="Close search" onClick={()=>dialog.current.close()}><X size={18}/></button>
        <button className="order-go" disabled={!term}><Ticket size={18}/>Search all e-ticket orders <kbd>Enter</kbd></button>
      </form>
      <h2>Events</h2>
      {status || (!matches.length && 'No matching events')}
      {!status && matches.map(event=><button key={event.id} onClick={()=>go('/?event='+encodeURIComponent(event.id))}>
        <CalendarDays size={17}/>{event.name}
      </button>)}
    </dialog>
  </>
}
