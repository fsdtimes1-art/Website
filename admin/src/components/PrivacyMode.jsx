import { useRef, useState, useLayoutEffect } from 'react'
import { EyeOff } from 'lucide-react'
import { getDashboard } from '../lib/api'

export default function PrivacyMode() {
  const dialog = useRef(null)
  const [counts, setCounts] = useState(null)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    if (sessionStorage.getItem('ft_privacy') === '1' && !dialog.current.open) open()
  }, [])
  function exit() {
    sessionStorage.removeItem('ft_privacy')
    dialog.current.close()
  }
  async function open() {
    sessionStorage.setItem('ft_privacy','1')
    dialog.current.showModal()
    setCounts(null)
    setFailed(false)
    try {
      const d = await getDashboard('')
      setCounts([
        ['E-ticket entries', d.scannedTickets],
        ['Paper entries', d.physicalTickets.scanned],
        ['Payments to review', d.awaitingReview],
        ['Awaiting proof', d.waiting]
      ])
    } catch { setFailed(true) }
  }
  return <>
    <button className="privacy-toggle" onClick={open} title="Privacy mode" aria-label="Privacy mode">
      <EyeOff size={17}/><span>Privacy mode</span>
    </button>
    <dialog className="privacy-screen" aria-label="Privacy mode" ref={dialog} onCancel={e=>e.preventDefault()}>
      <section>
        <small>FAISALABAD TIMES · PRIVACY MODE</small>
        <h1>All events</h1>
        <p>Snapshot for screen sharing. Customer details and revenue are hidden.</p>
        <div>{counts?.map(([label,count])=><article key={label}>{label}<strong>{count}</strong></article>)}</div>
        {failed ? <p>Counts unavailable</p> : !counts && <p>Loading counts…</p>}
        <button className="btn-ghost" onClick={exit}>Exit privacy mode</button>
      </section>
    </dialog>
  </>
}
