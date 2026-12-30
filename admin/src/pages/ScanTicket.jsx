// admin/src/pages/ScanTicket.jsx
//
// Universal gate scanner — handles online e-tickets AND physical tickets.
// Session/lap feature: start a named session per event, track every scan in
// real time (e-tickets and physical tickets shown separately), and download
// the session report as CSV at the end.

import { useEffect, useRef, useState } from 'react'
import { verifyTicket, getAdminEvents, getScannedReport, getGateCount, gateSearchTickets } from '../lib/api'

// ── Helpers ────────────────────────────────────────────────────
const SESSION_KEY = 'ft_scan_session'

// Web Audio API sound generator — zero external audio files needed
let sharedAudioCtx = null
function getAudioCtx() {
  if (typeof window === 'undefined') return null
  if (!sharedAudioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (Ctx) sharedAudioCtx = new Ctx()
  }
  if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {})
  }
  return sharedAudioCtx
}

function playScanSound(isValid, isVipOrPass = false) {
  try {
    const ctx = getAudioCtx()
    if (!ctx) return
    const now = ctx.currentTime

    if (isValid && isVipOrPass) {
      // Distinct 3-note gold chime for VIP / Table / Event Pass
      ;[1046.5, 1318.5, 1568].forEach((freq, idx) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(freq, now + idx * 0.07)
        gain.gain.setValueAtTime(0.26, now + idx * 0.07)
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.22)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now + idx * 0.07)
        osc.stop(now + idx * 0.07 + 0.23)
      })
    } else if (isValid) {
      // Pleasant ascending two-tone chime
      const osc1 = ctx.createOscillator()
      const gain1 = ctx.createGain()
      osc1.type = 'sine'
      osc1.frequency.setValueAtTime(880, now)
      osc1.frequency.setValueAtTime(1318.5, now + 0.09)
      gain1.gain.setValueAtTime(0.25, now)
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.28)
      osc1.connect(gain1)
      gain1.connect(ctx.destination)
      osc1.start(now)
      osc1.stop(now + 0.29)
    } else {
      // Urgent double-buzz alert for invalid / already scanned / warning
      ;[0, 0.16].forEach((offset) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sawtooth'
        osc.frequency.setValueAtTime(280, now + offset)
        osc.frequency.linearRampToValueAtTime(190, now + offset + 0.12)
        gain.gain.setValueAtTime(0.28, now + offset)
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now + offset)
        osc.stop(now + offset + 0.15)
      })
    }
  } catch {
    // Ignore audio errors if blocked by browser policy
  }
}

function loadSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null') }
  catch { return null }
}

function saveSession(s) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s))
  else    localStorage.removeItem(SESSION_KEY)
}

function exportSessionCSV(session) {
  const headers = ['Gate', 'Type', 'Ticket Tag', 'Distributor', 'Seat / Serial', 'Buyer Name', 'Category', 'Valid', 'Scanned At']
  const rows = session.scans.map(s => [
    s.gateName    || 'Main Gate',
    s.ticketType === 'physical' ? 'Physical' : (s.ticketType === 'event_pass' ? 'Event Pass' : 'E-Ticket'),
    (s.batchTag || 'paid').toUpperCase(),
    s.assignedTo  || '—',
    s.seat        || '—',
    s.buyerName   || '—',
    s.category    || '—',
    s.valid ? 'Yes' : `No — ${s.reason || ''}`,
    s.scannedAt,
  ].map(v => `"${String(v).replace(/"/g, '""')}"`))

  const csv  = [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  const slug = (session.eventName || 'session').replace(/\s+/g, '-').toLowerCase()
  a.href     = url
  a.download = `scan-session-${slug}-${new Date(session.startedAt).toISOString().split('T')[0]}.csv`
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

// ── Sub-components ─────────────────────────────────────────────

function ResultCard({ result, onNext }) {
  const t = result.ticket || {}
  const isValid    = result.valid
  const isPhysical = result.ticketType === 'physical'

  return (
    <div style={{
      background:   isValid ? 'rgba(34,197,94,0.08)'  : 'rgba(239,68,68,0.08)',
      border:       `1px solid ${isValid ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)'}`,
      borderRadius: '16px',
      padding:      '28px',
      marginTop:    '24px',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '20px' }}>
        <span style={{ fontSize: '40px' }}>{isValid ? '✅' : '❌'}</span>
        <div>
          <p style={{
            fontFamily:    'var(--font-display)',
            fontSize:      '22px',
            letterSpacing: '2px',
            color:         isValid ? '#4ade80' : '#f87171',
          }}>
            {isValid ? 'ADMITTED' : 'REJECTED'}
          </p>
          <p style={{ color: 'var(--gray-light)', fontSize: '13px', marginTop: '3px' }}>
            {result.message}
          </p>
          {isPhysical && (
            <span style={{
              display: 'inline-block', marginTop: '6px',
              background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.3)',
              color: 'var(--gold)', fontSize: '10px', fontWeight: '700',
              padding: '2px 8px', borderRadius: '10px', letterSpacing: '0.5px',
            }}>
              🎟️ PHYSICAL TICKET
            </span>
          )}
        </div>
      </div>

      {t.buyerName && (
        <div style={{
          display: 'grid', gridTemplateColumns: '1fr 1fr',
          gap: '14px', marginBottom: '20px',
        }}>
          {[
            { label: 'Name',     value: t.buyerName  },
            { label: 'Seat',     value: t.seat       },
            { label: 'Category', value: t.category   },
            { label: 'Event',    value: t.event       },
          ].map(item => item.value ? (
            <div key={item.label}>
              <p style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1px', textTransform: 'uppercase' }}>
                {item.label}
              </p>
              <p style={{ color: 'var(--white)', fontSize: '14px', fontWeight: '500', marginTop: '3px' }}>
                {item.value}
              </p>
            </div>
          ) : null)}
        </div>
      )}

      <button className="btn-gold" onClick={onNext} style={{ width: '100%', padding: '13px' }}>
        📷 Scan Next Ticket
      </button>
    </div>
  )
}

// Session live log panel
function SessionLog({ session }) {
  const eTickets  = session.scans.filter(s => s.ticketType !== 'physical')
  const physical  = session.scans.filter(s => s.ticketType === 'physical')
  const validOnly = session.scans.filter(s => s.valid)

  return (
    <div style={{ marginTop: '28px' }}>
      {/* Stats bar */}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
        {[
          { label: 'Total Scanned', value: session.scans.length, color: 'var(--white)' },
          { label: 'Admitted',      value: validOnly.length,      color: '#4ade80'       },
          { label: 'E-Tickets',     value: eTickets.length,       color: 'var(--gold)'   },
          { label: 'Physical',      value: physical.length,       color: '#29dcff'        },
          { label: 'Rejected',      value: session.scans.length - validOnly.length, color: '#f87171' },
        ].map(s => (
          <div key={s.label} style={{
            flex: '1 1 80px', minWidth: '80px',
            background: 'var(--black-3)',
            border: '1px solid rgba(255,255,255,0.06)',
            borderRadius: '8px', padding: '10px 14px', textAlign: 'center',
          }}>
            <p style={{
              fontFamily: 'var(--font-display)', fontSize: '24px',
              color: s.color, letterSpacing: '1px',
            }}>
              {s.value}
            </p>
            <p style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '1px', marginTop: '2px' }}>
              {s.label}
            </p>
          </div>
        ))}
      </div>

      {/* Two-column log */}
      {session.scans.length > 0 && (
        <div className="compact-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
          {/* E-Tickets */}
          <div>
            <p style={{ color: 'var(--gold)', fontSize: '10px', fontWeight: '700', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '8px' }}>
              🎟️ E-Tickets ({eTickets.length})
            </p>
            <div style={{
              background: 'var(--black-3)',
              border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '8px',
              maxHeight: '280px', overflowY: 'auto',
            }}>
              {eTickets.length === 0 ? (
                <p style={{ padding: '16px', color: 'var(--gray-dark)', fontSize: '12px', textAlign: 'center' }}>None yet</p>
              ) : eTickets.slice().reverse().map((s, i) => (
                <div key={i} style={{
                  padding: '9px 14px',
                  borderBottom: i < eTickets.length - 1 ? '1px solid rgba(255,255,255,0.04)' : 'none',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                }}>
                  <div>
                    <p style={{ color: s.valid ? 'var(--white)' : '#f87171', fontSize: '13px', fontWeight: '500' }}>
                      {s.seat || 'Unknown Seat'}
                    </p>
                    <p style={{ color: 'var(--gray-mid)', fontSize: '11px', marginTop: '1px' }}>
                      {s.buyerName || '—'} · {s.category || '—'}
                    </p>
                  </div>
                  <span style={{ fontSize: '14px' }}>{s.valid ? '✅' : '❌'}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Physical */}
          <div>
            <p style={{ color: '#29dcff', fontSize: '10px', fontWeight: '700', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '8px' }}>
              🎫 Physical ({physical.length})
            </p>
            <div style={{
              background: 'var(--black-3)',
              border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '8px',
              maxHeight: '280px', overflowY: 'auto',
            }}>
              {physical.length === 0 ? (
                <p style={{ padding: '16px', color: 'var(--gray-dark)', fontSize: '12px', textAlign: 'center' }}>None yet</p>
              ) : physical.slice().reverse().map((s, i) => (
                <div key={i} style={{
                  padding: '9px 14px',
                  borderBottom: i < physical.length - 1 ? '1px solid rgba(255,255,255,0.04)' : 'none',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                }}>
                  <div>
                    <p style={{ color: s.valid ? 'var(--white)' : '#f87171', fontSize: '12px', fontFamily: 'monospace' }}>
                      {s.seat || 'Unknown Serial'}
                    </p>
                    <p style={{ color: 'var(--gray-mid)', fontSize: '11px', marginTop: '1px' }}>
                      {s.category || '—'}
                    </p>
                  </div>
                  <span style={{ fontSize: '14px' }}>{s.valid ? '✅' : '❌'}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Main page ──────────────────────────────────────────────────
export default function ScanTicket() {
  const videoRef  = useRef(null)
  const canvasRef = useRef(null)
  const rafRef    = useRef(null)
  const streamRef = useRef(null)
  const frameRef  = useRef(0)      // frame counter for throttling

  const [mode,       setMode]       = useState('idle')   // idle | scanning | result
  const [result,     setResult]     = useState(null)
  const [error,      setError]      = useState(null)
  const [manualCode, setManualCode] = useState('')
  const [manualMode, setManualMode] = useState(false)
  const [verifying,  setVerifying]  = useState(false)

  // ── Auto-Scan & Kiosk controls ───────────────────────────────
  const [autoScan,        setAutoScan]        = useState(false)
  const autoScanRef       = useRef(false)
  const [soundEnabled,    setSoundEnabled]    = useState(true)
  const soundEnabledRef   = useRef(true)
  const [cooldownMs,      setCooldownMs]      = useState(3500)
  const cooldownRef       = useRef(3500)
  const [mirrorVideo,     setMirrorVideo]     = useState(false)
  const [cameras,         setCameras]         = useState([])
  const [selectedCamId,   setSelectedCamId]   = useState('')
  const [flashBanner,     setFlashBanner]     = useState(null)
  const [liveScans,       setLiveScans]       = useState([])
  const [selectedScan,    setSelectedScan]    = useState(null)
  const lastScannedRef    = useRef({ code: '', at: 0 })
  const verifyingRef      = useRef(false)
  const flashTimerRef     = useRef(null)
  const kioskRef          = useRef(null)
  const wasScanningRef    = useRef(false)
  const wakeLockRef       = useRef(null)
  const [exportingAll,    setExportingAll]    = useState(false)
  const [isOnline,        setIsOnline]        = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true))
  const [offlineQueue,    setOfflineQueue]    = useState(() => {
    try { return JSON.parse(localStorage.getItem('ft_offline_scan_queue') || '[]') }
    catch { return [] }
  })
  const [syncingQueue,    setSyncingQueue]    = useState(false)
  const [lockedEventId,   setLockedEventId]   = useState('')
  const lockedEventIdRef  = useRef('')
  const [gateTotalScans,  setGateTotalScans]  = useState(null)
  const [gateCatStats,    setGateCatStats]    = useState([])
  const [gateName,        setGateName]        = useState(() => localStorage.getItem('ft_gate_name') || 'Main Gate')
  const gateNameRef       = useRef(gateName)
  const [gateSearchQ,     setGateSearchQ]     = useState('')
  const [gateSearchRes,   setGateSearchRes]   = useState([])
  const [gateSearching,   setGateSearching]   = useState(false)
  useEffect(() => {
    gateNameRef.current = gateName
    try { localStorage.setItem('ft_gate_name', gateName) } catch {}
  }, [gateName])

  useEffect(() => { lockedEventIdRef.current = lockedEventId }, [lockedEventId])

  useEffect(() => {
    let live = true
    async function pollGateStats() {
      if (!navigator.onLine || document.hidden) return
      try {
        const targetEv = lockedEventIdRef.current || sessionRef.current?.eventId || ''
        const res = await getGateCount(targetEv)
        if (live && typeof res?.totalScanned === 'number') {
          setGateTotalScans(res.totalScanned)
          setGateCatStats(Array.isArray(res.byCategory) ? res.byCategory : [])
        }
      } catch {}
    }
    pollGateStats()
    const id = setInterval(pollGateStats, 30000)
    return () => { live = false; clearInterval(id) }
  }, [lockedEventId])

  useEffect(() => {
    localStorage.setItem('ft_offline_scan_queue', JSON.stringify(offlineQueue))
  }, [offlineQueue])

  const syncInProgress = useRef(false)
  async function syncOfflineQueue() {
    const queue = JSON.parse(localStorage.getItem('ft_offline_scan_queue') || '[]')
    if (!queue.length || syncInProgress.current) return
    syncInProgress.current = true
    setSyncingQueue(true)
    const remaining = []
    for (const item of queue) {
      try {
        const res = await verifyTicket(item.code, item.eventId || '', item.manual)
        setLiveScans(prev => [{
          id:         `sync-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          ticketType: res.ticketType || 'eticket',
          batchTag:   res.ticket?.batchTag || 'paid',
          assignedTo: res.ticket?.assignedTo || '',
          seat:       res.ticket?.seat || item.code.slice(0, 12),
          buyerName:  res.ticket?.buyerName || 'Offline Synced',
          category:   res.ticket?.category || '—',
          event:      res.ticket?.event || '—',
          valid:      Boolean(res.valid),
          reason:     res.valid ? 'Synced & Admitted' : (res.message || 'Rejected on sync'),
          scannedAt:  item.queuedAt,
        }, ...prev].slice(0, 100))
      } catch {
        remaining.push(item)
      }
    }
    const done = new Set(queue.filter(item=>!remaining.includes(item)).map(item=>JSON.stringify(item)))
    setOfflineQueue(prev=>prev.filter(item=>!done.has(JSON.stringify(item))))
    syncInProgress.current = false
    setSyncingQueue(false)
  }

  useEffect(() => {
    function onOnline()  { setIsOnline(true); syncOfflineQueue() }
    function onOffline() { setIsOnline(false) }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  useEffect(() => { autoScanRef.current = autoScan }, [autoScan])
  useEffect(() => { soundEnabledRef.current = soundEnabled }, [soundEnabled])
  useEffect(() => { cooldownRef.current = cooldownMs }, [cooldownMs])

  // Keep mobile screen awake while scanning + auto-resume camera when returning from background
  useEffect(() => {
    async function requestWakeLock() {
      try {
        if ('wakeLock' in navigator && wasScanningRef.current && !wakeLockRef.current) {
          wakeLockRef.current = await navigator.wakeLock.request('screen')
        }
      } catch {}
    }

    function handleVisibility() {
      if (document.visibilityState === 'visible' && wasScanningRef.current) {
        requestWakeLock()
        const track = streamRef.current?.getVideoTracks?.()[0]
        if (!track || track.readyState !== 'live') {
          startCamera()
        }
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      try { wakeLockRef.current?.release?.() } catch {}
      wakeLockRef.current = null
    }
  }, [])

  // ── jsQR as a REF (not state) — critical for RAF closure correctness.
  // If stored as state, scanFrame captures the value at render time and
  // never sees it update, so QR codes are never detected.
  // With a ref, jsQRRef.current is always read fresh on every RAF tick.
  const jsQRRef = useRef(null)

  // ── Session state
  const [session,        setSession]        = useState(() => loadSession())
  const sessionRef = useRef(session)          // ref so handleVerify sees latest session
  const [showStartModal, setShowStartModal] = useState(false)
  const [showEndModal,   setShowEndModal]   = useState(false)
  const [events,         setEvents]         = useState([])
  const [sessionForm,    setSessionForm]    = useState({ eventId: '', label: '' })

  // Keep sessionRef in sync
  useEffect(() => { sessionRef.current = session }, [session])

  // Load jsQR dynamically — store in REF, not state
  useEffect(() => {
    import('jsqr').then(mod => {
      jsQRRef.current = mod.default
    }).catch(() => {
      setError('QR scanning library failed to load. Use manual entry below.')
    })
    getAdminEvents().then(list=>{setEvents(list);if(list[0]?.locked)setLockedEventId(list[0].id)}).catch(console.error)
    return () => stopCamera()
  }, [])

  // Persist session to localStorage whenever it changes
  useEffect(() => { saveSession(session) }, [session])

  // ── Camera ──────────────────────────────────────────────────
  async function startCamera(deviceIdOverride = null) {
    setError(null)
    getAudioCtx() // unlock audio on user click
    try {
      const targetDevice = deviceIdOverride || selectedCamId
      const videoConstraints = targetDevice
        ? { deviceId: { exact: targetDevice }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }

      const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints })
      streamRef.current = stream

      // Enumerate available cameras once permission is granted
      try {
        const devs = await navigator.mediaDevices.enumerateDevices()
        setCameras(devs.filter(d => d.kind === 'videoinput'))
      } catch {}

      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
        wasScanningRef.current = true
        setMode('scanning')
        try {
          if ('wakeLock' in navigator && !wakeLockRef.current) {
            wakeLockRef.current = await navigator.wakeLock.request('screen')
          }
        } catch {}
        rafRef.current = requestAnimationFrame(scanFrame)
      }
    } catch (err) {
      setError(`Camera error: ${err.message}. Try manual entry below.`)
    }
  }

  function stopCamera() {
    wasScanningRef.current = false
    try { wakeLockRef.current?.release?.() } catch {}
    wakeLockRef.current = null
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop())
      streamRef.current = null
    }
    setMode('idle')
  }

  function scanFrame() {
    const video  = videoRef.current
    const canvas = canvasRef.current
    const qrFn   = jsQRRef.current   // read from ref — always the live value, no stale closure

    if (!video || !canvas || !qrFn) {
      rafRef.current = requestAnimationFrame(scanFrame); return
    }
    if (video.readyState !== video.HAVE_ENOUGH_DATA) {
      rafRef.current = requestAnimationFrame(scanFrame); return
    }

    // ── Throttle: only run jsQR every 3rd frame (≈20fps instead of 60fps).
    frameRef.current = (frameRef.current + 1) % 3
    if (frameRef.current !== 0) {
      rafRef.current = requestAnimationFrame(scanFrame); return
    }

    canvas.width  = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const code = qrFn(imageData.data, imageData.width, imageData.height)

    if (code && code.data) {
      if (autoScanRef.current) {
        const now = Date.now()
        const isDuplicate = lastScannedRef.current.code === code.data && (now - lastScannedRef.current.at) < cooldownRef.current
        if (!verifyingRef.current && !isDuplicate) {
          lastScannedRef.current = { code: code.data, at: now }
          handleVerify(code.data, true)
        }
      } else {
        stopCamera()
        handleVerify(code.data, false)
        return
      }
    }
    rafRef.current = requestAnimationFrame(scanFrame)
  }


  // ── Verify ──────────────────────────────────────────────────
  async function handleVerify(qrCode, isAuto = false, manual = false) {
    if (!qrCode.trim()) return
    verifyingRef.current = true
    setVerifying(true)
    setError(null)
    try {
      const raw = qrCode.trim()
      const data = await verifyTicket(raw, lockedEventIdRef.current || '', manual)

      const t = data.ticket || {}
      const isVipOrPass = Boolean(data.valid && (data.ticketType === 'event_pass' || /vip|table|vvip/i.test(t.category || '')))

      // Play audio feedback (VIP fanfare, Green chime, or Red warning buzz)
      if (soundEnabledRef.current) {
        playScanSound(Boolean(data.valid), isVipOrPass)
      }

      const entry = {
        id:         `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        gateName:   gateNameRef.current || 'Main Gate',
        ticketType: data.ticketType || 'eticket',
        batchTag:   t.batchTag   || 'paid',
        assignedTo: t.assignedTo || '',
        seat:       t.seat       || t.seat_number || '—',
        buyerName:  t.buyerName  || '—',
        category:   t.category   || '—',
        event:      t.event      || sessionRef.current?.eventName || '—',
        valid:      Boolean(data.valid),
        reason:     data.valid ? (isVipOrPass ? 'VIP / Pass Admitted' : 'Verified & Admitted') : (data.message || 'Rejected'),
        scannedAt:  new Date().toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi', hour12: true }),
      }

      setLiveScans(prev => [entry, ...prev].slice(0, 100))

      if (isAuto) {
        if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
        setFlashBanner({
          valid:   Boolean(data.valid),
          title:   data.valid ? (isVipOrPass ? '⭐ VIP / PASS ADMITTED' : 'ADMITTED') : 'REJECTED',
          message: data.message,
          name:    t.buyerName || '',
          detail:  `${t.seat || ''} ${t.category ? `· ${t.category}` : ''}`.trim(),
        })
        flashTimerRef.current = setTimeout(() => setFlashBanner(null), 2600)
      } else {
        setResult(data)
        setMode('result')
      }

      // Add to session log if a session is active
      const activeSession = sessionRef.current
      if (activeSession) {
        setSession(prev => ({ ...prev, scans: [...prev.scans, entry] }))
      }
    } catch (err) {
      if (soundEnabledRef.current) playScanSound(false)
      const isNetworkErr = !navigator.onLine || /failed to fetch|networkerror|load failed/i.test(String(err.message || ''))
      if (isNetworkErr && qrCode.trim().startsWith('FTL1.')) {
        setError('Live ticket requires internet. Hold entry and rescan a fresh code when online.')
        if(isAuto) {
          setFlashBanner({valid:false,title:'OFFLINE',message:'Hold entry. Rescan live QR online.'})
          flashTimerRef.current=setTimeout(()=>setFlashBanner(null),3000)
        }
        return
      }
      if (isNetworkErr) {
        const queuedItem = {
          manual,
          id:       `q-${Date.now()}`,
          code:     qrCode.trim(),
          eventId:  lockedEventIdRef.current || '',
          queuedAt: new Date().toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi', hour12: true }),
        }
        setOfflineQueue(prev => [...prev, queuedItem])
      }
      if (isAuto) {
        if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
        setFlashBanner({
          valid:   false,
          title:   isNetworkErr ? 'OFFLINE — QUEUED' : 'ERROR',
          message: isNetworkErr ? 'Unverified. Hold entry until confirmed.' : err.message,
          name:    '',
          detail:  '',
        })
        flashTimerRef.current = setTimeout(() => setFlashBanner(null), 2600)
      } else {
        setError(isNetworkErr ? 'Do not admit yet. Scan queued locally and will retry automatically when connection returns.' : err.message)
      }
    } finally {
      verifyingRef.current = false
      setVerifying(false)
    }
  }

  function handleReset() {
    setResult(null)
    setMode('idle')
    setManualCode('')
    setError(null)
  }

  // ── Session management ────────────────────────────────────────
  function startSession() {
    if (!sessionForm.eventId) return
    const event = events.find(e => e.id === sessionForm.eventId)
    const s = {
      eventId:   sessionForm.eventId,
      eventName: event?.name || 'Unknown Event',
      label:     sessionForm.label.trim() || 'Main Gate',
      startedAt: new Date().toISOString(),
      scans:     [],
    }
    setSession(s)
    setShowStartModal(false)
    setSessionForm({ eventId: '', label: '' })
  }

  function endSession() {
    exportSessionCSV(session)
    setSession(null)
    setShowEndModal(false)
  }

  function discardSession() {
    setSession(null)
    setShowEndModal(false)
  }

  async function handleExportServerAll() {
    setExportingAll(true)
    try {
      const evId   = session?.eventId || ''
      const evName = session?.eventName || 'all-events'
      const data   = await getScannedReport(evId)
      const rows   = (data.scans || []).map(s => [
        s.ticketType,
        (s.batchTag || 'paid').toUpperCase(),
        s.assignedTo || '—',
        s.batchRef   || '—',
        s.seat,
        s.buyerName,
        s.category,
        s.event,
        s.scannedAt ? new Date(s.scannedAt).toLocaleString('en-PK', { timeZone: 'Asia/Karachi', hour12: true }) : '—',
      ].map(v => `"${String(v).replace(/"/g, '""')}"`))

      const headers = ['Type', 'Ticket Tag', 'Distributor', 'Batch Ref', 'Seat / Serial', 'Holder Name', 'Category', 'Event', 'Scanned At']
      const csv  = [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n')
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      const slug = evName.replace(/\s+/g, '-').toLowerCase()
      a.href     = url
      a.download = `all-mobiles-scans-${slug}-${new Date().toISOString().split('T')[0]}.csv`
      document.body.appendChild(a); a.click(); document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch (err) {
      alert(`Export failed: ${err.message}`)
    } finally {
      setExportingAll(false)
    }
  }

  // ── Render ───────────────────────────────────────────────────
  return (
    <div className="admin-form-page" ref={kioskRef} style={{ padding: '36px 40px', maxWidth: '1320px', background: 'var(--black)' }}>

      {/* ── Page header ── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '14px', marginBottom: '28px' }}>
        <div>
          <p style={{ color: 'var(--gray-mid)', fontSize: '11px', fontWeight: '600', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px' }}>
            Gate Operations
          </p>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '40px', letterSpacing: '3px', color: 'var(--white)', lineHeight: '1' }}>
            SCAN TICKET
          </h1>
          {gateTotalScans !== null && (
            <p style={{ marginTop: '8px', display: 'inline-flex', alignItems: 'center', gap: '8px', background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.28)', color: '#86efac', padding: '4px 10px', borderRadius: '999px', fontSize: '11px', fontWeight: '600' }}>
              <span>● Live Gate Sync:</span>
              <strong>{gateTotalScans} total admitted across all gates</strong>
            </p>
          )}
          {gateCatStats.length > 0 && (
            <div style={{ marginTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {gateCatStats.map(c => (
                <span key={c.name} style={{ fontSize: '11px', padding: '3px 9px', borderRadius: '8px', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', color: 'var(--gray-light)' }}>
                  <strong style={{ color: 'var(--gold)' }}>{c.name}:</strong> {c.entered}/{c.total}
                </span>
              ))}
            </div>
          )}
          <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11px', color: 'var(--gray-mid)', textTransform: 'uppercase', letterSpacing: '1px' }}>Gate Label:</span>
            <input
              className="input"
              value={gateName}
              onChange={e => setGateName(e.target.value)}
              placeholder="e.g. Main Gate / VIP Gate"
              style={{ width: '190px', padding: '6px 10px', fontSize: '12px' }}
            />
          </div>
        </div>

        {/* Session controls */}
        {session ? (
          <div style={{
            background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)',
            borderRadius: '12px', padding: '12px 18px',
          }}>
            <p style={{ color: 'var(--gold)', fontSize: '10px', fontWeight: '700', letterSpacing: '1.5px', textTransform: 'uppercase' }}>
              📋 Active Session
            </p>
            <p style={{ color: 'var(--white)', fontSize: '13px', fontWeight: '500', marginTop: '3px' }}>
              {session.label} · {session.eventName}
            </p>
            <p style={{ color: 'var(--gray-mid)', fontSize: '11px', marginTop: '2px' }}>
              {session.scans.length} scan{session.scans.length !== 1 ? 's' : ''} · started {new Date(session.startedAt).toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi', hour12: true })}
            </p>
            <div style={{ display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap' }}>
              <button
                onClick={() => exportSessionCSV(session)}
                style={{
                  background: 'rgba(245,158,11,0.15)', border: '1px solid rgba(245,158,11,0.35)',
                  color: 'var(--gold)', fontSize: '11px', fontWeight: '700', padding: '6px 12px',
                  borderRadius: '8px', cursor: 'pointer',
                }}
              >
                ⬇ This Phone CSV
              </button>
              <button
                onClick={handleExportServerAll}
                disabled={exportingAll}
                title="Download combined scan report from ALL 3-4 mobiles synced via server"
                style={{
                  background: 'rgba(34,197,94,0.15)', border: '1px solid rgba(34,197,94,0.35)',
                  color: '#4ade80', fontSize: '11px', fontWeight: '700', padding: '6px 12px',
                  borderRadius: '8px', cursor: exportingAll ? 'not-allowed' : 'pointer',
                }}
              >
                {exportingAll ? '⏳…' : '📊 All Mobiles CSV'}
              </button>
              <button
                onClick={() => setShowEndModal(true)}
                style={{
                  background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
                  color: '#f87171', fontSize: '11px', fontWeight: '700', padding: '6px 12px',
                  borderRadius: '8px', cursor: 'pointer',
                }}
              >
                ✕ End Session
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              onClick={() => setShowStartModal(true)}
              className="btn-ghost"
              style={{ fontSize: '13px', padding: '10px 18px' }}
            >
              📋 Start Scan Session
            </button>
            <button
              onClick={handleExportServerAll}
              disabled={exportingAll}
              title="Download combined scan report from ALL mobiles synced via server"
              style={{
                background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.3)',
                color: '#4ade80', fontSize: '12px', fontWeight: '700', padding: '10px 16px',
                borderRadius: '8px', cursor: exportingAll ? 'not-allowed' : 'pointer',
              }}
            >
              {exportingAll ? '⏳ Exporting…' : '📊 Export All Mobiles CSV'}
            </button>
          </div>
        )}
      </div>

      {/* ── Offline / Pending Sync Banner ── */}
      {(!isOnline || offlineQueue.length > 0) && (
        <div style={{
          background: !isOnline ? 'rgba(239, 68, 68, 0.12)' : 'rgba(255, 209, 0, 0.1)',
          border: `1px solid ${!isOnline ? 'rgba(239, 68, 68, 0.4)' : 'rgba(255, 209, 0, 0.35)'}`,
          borderRadius: '12px', padding: '12px 18px', marginBottom: '16px',
          display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '15px' }}>{!isOnline ? '📡' : '🔄'}</span>
            <div>
              <div style={{ fontSize: '13px', fontWeight: 700, color: !isOnline ? '#fca5a5' : 'var(--gold)' }}>
                {!isOnline
                  ? 'Offline Mode — Scans are being queued locally'
                  : `Connection Restored — ${offlineQueue.length} queued scan(s) ready to sync`}
              </div>
              {offlineQueue.length > 0 && (
                <div style={{ fontSize: '11px', color: 'var(--gray)', marginTop: '2px' }}>
                  {offlineQueue.length} ticket scan{offlineQueue.length === 1 ? '' : 's'} stored in browser queue. Will auto-sync when online.
                </div>
              )}
            </div>
          </div>
          {offlineQueue.length > 0 && (
            <button
              type="button"
              onClick={() => syncOfflineQueue()}
              disabled={!isOnline || syncingQueue}
              className="btn-gold"
              style={{
                padding: '7px 14px', fontSize: '11px',
                opacity: (!isOnline || syncingQueue) ? 0.5 : 1,
                cursor: (!isOnline || syncingQueue) ? 'not-allowed' : 'pointer',
              }}
            >
              {syncingQueue ? 'Syncing...' : `🔄 Sync Now (${offlineQueue.length})`}
            </button>
          )}
        </div>
      )}

      {/* ── Auto-Scan & Kiosk Toolbar ── */}
      <div style={{
        background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.06)',
        borderRadius: '12px', padding: '14px 18px', marginBottom: '20px',
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between',
      }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px' }}>
          {/* Event Lock Selector */}
          <div className="event-lock" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '11px', color: 'var(--gray-mid)', fontWeight: '600', textTransform: 'uppercase' }}>🔒 Event Lock:</span>
            <select
              className="input"
              disabled={!!events[0]?.locked} value={lockedEventId}
              onChange={e => setLockedEventId(e.target.value)}
              style={{ fontSize: '12px', padding: '6px 10px', width: 'auto', minWidth: '170px', borderColor: lockedEventId ? 'rgba(245,158,11,0.45)' : undefined }}
            >
              <option value="">All Events (Unlocked)</option>
              {events.map(ev => (
                <option key={ev.id} value={ev.id}>{ev.name}</option>
              ))}
            </select>
          </div>
          {/* Auto-Scan Mode toggle */}
          <label style={{
            display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer',
            background: autoScan ? 'rgba(245,158,11,0.12)' : 'var(--black-3)',
            border: autoScan ? '1px solid rgba(245,158,11,0.4)' : '1px solid rgba(255,255,255,0.08)',
            padding: '7px 12px', borderRadius: '8px',
          }}>
            <input
              type="checkbox"
              checked={autoScan}
              onChange={e => {
                setAutoScan(e.target.checked)
                getAudioCtx()
              }}
              style={{ accentColor: 'var(--gold)', width: '16px', height: '16px', cursor: 'pointer' }}
            />
            <span style={{ color: autoScan ? 'var(--gold)' : 'var(--white)', fontSize: '12px', fontWeight: '700' }}>
              ⚡ Auto-Scan Mode (Continuous)
            </span>
          </label>

          {/* Sound toggle + Test */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px', color: 'var(--gray-light)' }}>
              <input
                type="checkbox"
                checked={soundEnabled}
                onChange={e => {
                  setSoundEnabled(e.target.checked)
                  if (e.target.checked) getAudioCtx()
                }}
                style={{ accentColor: '#4ade80', width: '15px', height: '15px' }}
              />
              🔊 Sound Alerts
            </label>
            <button
              type="button"
              onClick={() => { getAudioCtx(); playScanSound(true); setTimeout(() => playScanSound(false), 380) }}
              title="Test Valid (Green) & Alert (Red) sounds"
              style={{
                background: 'transparent', border: '1px solid rgba(255,255,255,0.12)',
                color: 'var(--gray-mid)', fontSize: '11px', padding: '4px 8px', borderRadius: '6px', cursor: 'pointer',
              }}
            >
              Test
            </button>
          </div>

          {/* Cooldown selector */}
          {autoScan && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ color: 'var(--gray-mid)', fontSize: '11px' }}>Cooldown:</span>
              <select
                className="input"
                value={cooldownMs}
                onChange={e => setCooldownMs(Number(e.target.value))}
                style={{ width: 'auto', padding: '4px 8px', fontSize: '11px' }}
              >
                <option value={2000}>2.0s</option>
                <option value={3500}>3.5s</option>
                <option value={5000}>5.0s</option>
              </select>
            </div>
          )}

          {/* Mirror webcam toggle */}
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px', color: 'var(--gray-light)' }}>
            <input
              type="checkbox"
              checked={mirrorVideo}
              onChange={e => setMirrorVideo(e.target.checked)}
              style={{ accentColor: 'var(--gold)', width: '15px', height: '15px' }}
            />
            🪞 Mirror
          </label>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {/* Camera Selector */}
          {cameras.length > 1 && (
            <select
              className="input"
              value={selectedCamId}
              onChange={e => {
                const id = e.target.value
                setSelectedCamId(id)
                if (mode === 'scanning') {
                  stopCamera()
                  setTimeout(() => startCamera(id), 150)
                }
              }}
              style={{ width: 'auto', maxWidth: '180px', padding: '5px 8px', fontSize: '11px' }}
            >
              <option value="">Default Camera</option>
              {cameras.map((cam, idx) => (
                <option key={cam.deviceId} value={cam.deviceId}>
                  {cam.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}

          {/* Fullscreen Kiosk */}
          <button
            type="button"
            onClick={() => {
              if (!document.fullscreenElement) kioskRef.current?.requestFullscreen?.()
              else document.exitFullscreen?.()
            }}
            style={{
              background: 'var(--black-3)', border: '1px solid rgba(255,255,255,0.1)',
              color: 'var(--gray-light)', fontSize: '11px', fontWeight: '600',
              padding: '6px 10px', borderRadius: '8px', cursor: 'pointer',
            }}
          >
            ⛶ Fullscreen
          </button>
        </div>
      </div>

      {/* ── Main 2-column grid: Scanner (left) + Live Side Feed (right) ── */}
      <div className="split-workspace" style={{ display: 'grid', gridTemplateColumns: 'minmax(340px, 1.35fr) minmax(290px, 1fr)', gap: '20px', alignItems: 'start' }}>

      {/* ── Scanner card ── */}
      <div style={{
        background: 'var(--black-2)',
        border: flashBanner
          ? `2px solid ${flashBanner.valid ? '#4ade80' : '#f87171'}`
          : '1px solid rgba(255,255,255,0.06)',
        borderRadius: '16px', overflow: 'hidden', transition: 'border-color 0.2s',
      }}>

        {/* Camera viewport */}
        <div style={{
          position: 'relative', background: '#000',
          aspectRatio: '16/9', maxHeight: '380px',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <video
            ref={videoRef}
            style={{
              width: '100%', height: '100%', objectFit: 'cover',
              display: mode === 'scanning' ? 'block' : 'none',
              transform: mirrorVideo ? 'scaleX(-1)' : 'none',
            }}
            playsInline muted
          />
          <canvas ref={canvasRef} style={{ display: 'none' }} />

          {mode === 'idle' && (
            <button onClick={() => startCamera()} className="btn-gold" style={{ padding: '14px 32px', fontSize: '15px' }}>
              📷 Start Camera
            </button>
          )}

          {mode === 'scanning' && (
            <>
              {/* Aiming reticle */}
              <div style={{
                position: 'absolute', inset: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                pointerEvents: 'none',
              }}>
                <div style={{
                  width: '200px', height: '200px',
                  border: `2px solid ${flashBanner ? (flashBanner.valid ? '#4ade80' : '#f87171') : 'rgba(245,158,11,0.7)'}`,
                  borderRadius: '12px',
                  boxShadow: '0 0 0 9999px rgba(0,0,0,0.4)',
                }} />
              </div>

              {/* Auto-Scan Flash Banner */}
              {flashBanner && (
                <div style={{
                  position: 'absolute', bottom: '14px', left: '14px', right: '14px',
                  background: flashBanner.valid ? 'rgba(22,163,74,0.92)' : 'rgba(220,38,38,0.94)',
                  borderRadius: '12px', padding: '12px 16px',
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px',
                  boxShadow: '0 8px 25px rgba(0,0,0,0.5)',
                }}>
                  <div>
                    <p style={{ color: '#fff', fontFamily: 'var(--font-display)', fontSize: '20px', letterSpacing: '2px', lineHeight: 1 }}>
                      {flashBanner.valid ? '✅' : '❌'} {flashBanner.title} {flashBanner.name ? `— ${flashBanner.name}` : ''}
                    </p>
                    <p style={{ color: 'rgba(255,255,255,0.9)', fontSize: '12px', marginTop: '3px' }}>
                      {flashBanner.detail || flashBanner.message}
                    </p>
                  </div>
                </div>
              )}

              <button
                onClick={stopCamera}
                style={{
                  position: 'absolute', top: '12px', right: '12px',
                  background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.2)',
                  color: '#fff', fontSize: '12px', padding: '6px 12px', borderRadius: '8px',
                  cursor: 'pointer',
                }}
              >
                ✕ Stop
              </button>
            </>
          )}
        </div>

        <div style={{ padding: '24px 28px' }}>

          {/* Error */}
          {error && (
            <div style={{
              background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.25)',
              borderRadius: '8px', padding: '12px 16px', color: '#f87171',
              fontSize: '13px', marginBottom: '16px',
            }}>
              ⚠️ {error}
            </div>
          )}

          {/* Result card */}
          {mode === 'result' && result && (
            <ResultCard result={result} onNext={handleReset} />
          )}

          {/* Manual entry */}
          {mode !== 'scanning' && (
            <div style={{ marginTop: mode === 'result' ? '16px' : '0' }}>
              <button
                onClick={() => setManualMode(m => !m)}
                style={{
                  background: 'none', border: 'none',
                  color: 'var(--gray-mid)', fontSize: '12px', cursor: 'pointer',
                  padding: '0', textDecoration: 'underline',
                }}
              >
                {manualMode ? '▲ Hide manual entry' : '▼ Enter QR code manually'}
              </button>

              {manualMode && (
                <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                  <input
                    className="input"
                    placeholder="Paste QR / serial code here…"
                    value={manualCode}
                    onChange={e => setManualCode(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleVerify(manualCode,false,true)}
                    style={{ flex: 1 }}
                  />
                  <button
                    className="btn-gold"
                    onClick={() => handleVerify(manualCode,false,true)}
                    disabled={verifying || !manualCode.trim()}
                    style={{ whiteSpace: 'nowrap', opacity: !manualCode.trim() ? 0.5 : 1 }}
                  >
                    {verifying ? '…' : 'Verify'}
                  </button>
                </div>
              )}

              {/* Backup Gate Search by Name / Phone / Seat */}
              <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                <p style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '700', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '6px' }}>
                  Backup Check-In Search (Name / Phone / Seat)
                </p>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    className="input"
                    placeholder="Search attendee name, phone, or seat…"
                    value={gateSearchQ}
                    onChange={e => setGateSearchQ(e.target.value)}
                    onKeyDown={async e => {
                      if (e.key === 'Enter' && gateSearchQ.trim().length >= 2) {
                        setGateSearching(true)
                        try { setGateSearchRes(await gateSearchTickets(gateSearchQ.trim(), lockedEventIdRef.current || '')) } catch {}
                        setGateSearching(false)
                      }
                    }}
                    style={{ flex: 1, fontSize: '12px', padding: '8px 12px' }}
                  />
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={gateSearching || gateSearchQ.trim().length < 2}
                    onClick={async () => {
                      setGateSearching(true)
                      try { setGateSearchRes(await gateSearchTickets(gateSearchQ.trim(), lockedEventIdRef.current || '')) } catch {}
                      setGateSearching(false)
                    }}
                    style={{ fontSize: '12px', padding: '8px 12px' }}
                  >
                    {gateSearching ? '…' : 'Find'}
                  </button>
                </div>
                {gateSearchRes.length > 0 && (
                  <div style={{ marginTop: '8px', display: 'grid', gap: '6px', maxHeight: '190px', overflowY: 'auto' }}>
                    {gateSearchRes.map(t => (
                      <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', padding: '8px 10px', borderRadius: '8px', background: 'var(--black-3)', border: '1px solid rgba(255,255,255,0.08)', fontSize: '12px' }}>
                        <div>
                          <strong style={{ color: 'var(--white)' }}>{t.buyerName}</strong> · <span style={{ color: 'var(--gold)' }}>{t.seat}</span> ({t.category})
                          {t.buyerPhone && <div style={{ color: 'var(--gray-mid)', fontSize: '11px' }}>{t.buyerPhone}</div>}
                        </div>
                        {t.scanned ? (
                          <span style={{ color: '#4ade80', fontSize: '11px', fontWeight: '700' }}>✓ Entered</span>
                        ) : t.qrCode ? (
                          <button type="button" className="btn-gold" style={{ padding: '5px 10px', fontSize: '11px' }} onClick={() => { setGateSearchRes([]); setGateSearchQ(''); handleVerify(t.qrCode, false, false) }}>
                            Admit
                          </button>
                        ) : (
                          <span style={{ color: 'var(--gray-mid)', fontSize: '11px' }}>Live QR</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Verifying spinner */}
          {verifying && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '14px' }}>
              <div className="spinner" />
              <p style={{ color: 'var(--gray-light)', fontSize: '13px' }}>Verifying ticket…</p>
            </div>
          )}
        </div>
      </div>

      {/* ── RIGHT: Live Scan Feed (Click any item for full details) ── */}
      <div style={{
        background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.06)',
        borderRadius: '16px', padding: '20px', maxHeight: '540px', display: 'flex', flexDirection: 'column',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '18px', letterSpacing: '1.5px', color: 'var(--white)' }}>
              LIVE SCAN FEED ({liveScans.length})
            </h2>
            <p style={{ color: 'var(--gray-mid)', fontSize: '11px' }}>
              Click any entry to inspect full details
            </p>
          </div>
          {liveScans.length > 0 && (
            <button
              type="button"
              onClick={() => setLiveScans([])}
              style={{ background: 'transparent', border: 'none', color: 'var(--gray-mid)', fontSize: '11px', cursor: 'pointer' }}
            >
              Clear
            </button>
          )}
        </div>

        {liveScans.length === 0 ? (
          <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--gray-dark)', fontSize: '13px' }}>
            No scans yet. Start camera or enter a code to see live entries here.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', overflowY: 'auto', paddingRight: '4px' }}>
            {liveScans.map(item => (
              <button
                type="button"
                key={item.id}
                onClick={() => setSelectedScan(item)}
                style={{
                  width: '100%', textAlign: 'left', cursor: 'pointer',
                  background: item.valid ? 'rgba(34,197,94,0.08)' : 'rgba(239,68,68,0.09)',
                  border: `1px solid ${item.valid ? 'rgba(34,197,94,0.28)' : 'rgba(239,68,68,0.32)'}`,
                  borderRadius: '10px', padding: '10px 12px',
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '13px' }}>{item.valid ? '🟢' : '🔴'}</span>
                    <span style={{ color: 'var(--white)', fontSize: '13px', fontWeight: '600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.buyerName !== '—' ? item.buyerName : item.seat}
                    </span>
                  </div>
                  <p style={{ color: 'var(--gray-mid)', fontSize: '11px', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.seat} · {item.category}
                  </p>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <span style={{
                    display: 'inline-block', fontSize: '10px', fontWeight: '700',
                    color: item.valid ? '#4ade80' : '#f87171',
                  }}>
                    {item.valid ? 'VALID' : 'INVALID'}
                  </span>
                  <p style={{ color: 'var(--gray-dark)', fontSize: '10px', marginTop: '2px' }}>{item.scannedAt}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      </div>

      {/* ── Scan Detail Modal (opened when clicking a side list entry) ── */}
      {selectedScan && (
        <div
          onClick={() => setSelectedScan(null)}
          style={{
            position: 'fixed', inset: 0, zIndex: 10000,
            background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: 'var(--black-2)',
              border: `1px solid ${selectedScan.valid ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}`,
              borderRadius: '16px', width: '100%', maxWidth: '420px', padding: '26px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <span style={{
                fontFamily: 'var(--font-display)', fontSize: '22px', letterSpacing: '2px',
                color: selectedScan.valid ? '#4ade80' : '#f87171',
              }}>
                {selectedScan.valid ? '✅ ADMITTED' : '❌ REJECTED'}
              </span>
              <button
                type="button"
                onClick={() => setSelectedScan(null)}
                style={{ background: 'transparent', border: 'none', color: 'var(--gray-mid)', fontSize: '18px', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div className="compact-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
              {[
                { label: 'Holder Name', value: selectedScan.buyerName },
                { label: 'Seat / Pass ID', value: selectedScan.seat },
                { label: 'Category / Info', value: selectedScan.category },
                { label: 'Type', value: selectedScan.ticketType },
                { label: 'Event', value: selectedScan.event },
                { label: 'Scanned At', value: selectedScan.scannedAt },
              ].map(f => (
                <div key={f.label}>
                  <p style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', textTransform: 'uppercase' }}>{f.label}</p>
                  <p style={{ color: 'var(--white)', fontSize: '13px', fontWeight: '500', marginTop: '2px' }}>{f.value || '—'}</p>
                </div>
              ))}
            </div>

            <div style={{
              background: 'var(--black-3)', borderRadius: '8px', padding: '10px 12px',
              color: selectedScan.valid ? '#4ade80' : '#fca5a5', fontSize: '12px', marginBottom: '16px',
            }}>
              {selectedScan.reason}
            </div>

            <button type="button" onClick={() => setSelectedScan(null)} className="btn-gold" style={{ width: '100%', padding: '10px' }}>
              Close
            </button>
          </div>
        </div>
      )}

      {/* ── Session log (shown while session is active) ── */}
      {session && <SessionLog session={session} />}

      {/* ── Start Session Modal ── */}
      {showStartModal && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
        }}>
          <div style={{
            background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: '16px', width: '100%', maxWidth: '440px', padding: '30px',
          }}>
            <p style={{ color: 'var(--gold)', fontSize: '10px', fontWeight: '700', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px' }}>
              New Scan Session
            </p>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '26px', letterSpacing: '2px', color: 'var(--white)', marginBottom: '22px' }}>
              START SESSION
            </h2>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1.5px', textTransform: 'uppercase', display: 'block', marginBottom: '6px' }}>
                Event *
              </label>
              <select
                className="input"
                value={sessionForm.eventId}
                onChange={e => setSessionForm(f => ({ ...f, eventId: e.target.value }))}
                required
              >
                <option value="">— Select event —</option>
                {events.map(ev => <option key={ev.id} value={ev.id}>{ev.name}</option>)}
              </select>
            </div>

            <div style={{ marginBottom: '22px' }}>
              <label style={{ color: 'var(--gray-mid)', fontSize: '10px', fontWeight: '600', letterSpacing: '1.5px', textTransform: 'uppercase', display: 'block', marginBottom: '6px' }}>
                Gate / Label (optional)
              </label>
              <input
                className="input"
                placeholder="e.g. Main Gate, VIP Entry, Lap 1…"
                value={sessionForm.label}
                onChange={e => setSessionForm(f => ({ ...f, label: e.target.value }))}
              />
            </div>

            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                onClick={() => setShowStartModal(false)}
                className="btn-ghost"
                style={{ flex: 1, padding: '12px' }}
              >
                Cancel
              </button>
              <button
                onClick={startSession}
                className="btn-gold"
                disabled={!sessionForm.eventId}
                style={{ flex: 1.5, padding: '12px', opacity: !sessionForm.eventId ? 0.5 : 1 }}
              >
                Start Session
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── End Session Modal ── */}
      {showEndModal && session && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
        }}>
          <div style={{
            background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: '16px', width: '100%', maxWidth: '440px', padding: '30px',
          }}>
            <p style={{ color: 'var(--gold)', fontSize: '10px', fontWeight: '700', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px' }}>
              Session Summary
            </p>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '26px', letterSpacing: '2px', color: 'var(--white)', marginBottom: '16px' }}>
              END SESSION
            </h2>

            {/* Summary stats */}
            <div style={{
              background: 'var(--black-3)', border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '10px', padding: '16px 18px', marginBottom: '20px',
            }}>
              <p style={{ color: 'var(--white)', fontSize: '14px', fontWeight: '500', marginBottom: '12px' }}>
                {session.label} · {session.eventName}
              </p>
              {[
                ['Total Scanned',   session.scans.length],
                ['Admitted',        session.scans.filter(s => s.valid).length],
                ['E-Tickets',       session.scans.filter(s => s.ticketType !== 'physical').length],
                ['Physical',        session.scans.filter(s => s.ticketType === 'physical').length],
                ['Rejected',        session.scans.filter(s => !s.valid).length],
              ].map(([label, val]) => (
                <div key={label} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <span style={{ color: 'var(--gray-light)', fontSize: '13px' }}>{label}</span>
                  <span style={{ color: 'var(--white)', fontSize: '13px', fontWeight: '600' }}>{val}</span>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <button
                onClick={endSession}
                className="btn-gold"
                style={{ width: '100%', padding: '13px' }}
              >
                ⬇ Download CSV & End Session
              </button>
              <button
                onClick={() => setShowEndModal(false)}
                className="btn-ghost"
                style={{ width: '100%', padding: '12px' }}
              >
                Keep Session Open
              </button>
              <button
                onClick={discardSession}
                style={{
                  width: '100%', padding: '10px',
                  background: 'none', border: 'none',
                  color: '#f87171', fontSize: '12px', cursor: 'pointer',
                }}
              >
                Discard session without saving
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
