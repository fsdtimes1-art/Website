import { useEffect, useState, useRef } from 'react'
import { getAdminEvents, generateEventPassFile } from '../lib/api'

const PASS_TYPES = [
  { value: 'Vendor Pass',     icon: '🏪', orgLabel: 'Vendor / Stall Name',     roleLabel: 'Stall / Product'      },
  { value: 'Management Pass', icon: '💼', orgLabel: 'Team / Department',       roleLabel: 'Management Role'      },
  { value: 'Media Pass',      icon: '📸', orgLabel: 'Media House / Channel',   roleLabel: 'Role (e.g. Press)'    },
  { value: 'Crew Pass',       icon: '🎧', orgLabel: 'Crew / Production Team',  roleLabel: 'Crew Duty / Stage'    },
  { value: 'VIP Guest Pass',  icon: '⭐', orgLabel: 'Company / Affiliation',   roleLabel: 'Access / Notes'       },
  { value: 'Custom',          icon: '🪪', orgLabel: 'Organization / Company',  roleLabel: 'Role / Notes'         },
]

const SIZE_PRESETS = [
  { label: 'Lanyard (90×130mm)',    w: 90,  h: 130, qrX: 28, qrY: 56, qrSize: 36, infoX: 8, infoY: 12 },
  { label: 'Horizontal (180×70mm)', w: 180, h: 70,  qrX: 74, qrY: 14, qrSize: 24, infoX: 6, infoY: 16 },
  { label: 'ID Card (85×55mm)',     w: 85,  h: 55,  qrX: 66, qrY: 18, qrSize: 22, infoX: 6, infoY: 14 },
]

function makePassId(index = 1) {
  const yr = new Date().getFullYear()
  return `PASS-${yr}-${String(index).padStart(3, '0')}`
}

export default function EventPasses() {
  const [events, setEvents] = useState([])
  const [passes, setPasses] = useState([])

  // Current pass form
  const [passType,     setPassType]     = useState('Vendor Pass')
  const [customType,   setCustomType]   = useState('')
  const [eventName,    setEventName]    = useState('')
  const [holderName,   setHolderName]   = useState('')
  const [organization, setOrganization] = useState('')
  const [roleOrStall,  setRoleOrStall]  = useState('')
  const [phone,        setPhone]        = useState('')
  const [passId,       setPassId]       = useState(makePassId(1))
  const [reentryAllowed, setReentryAllowed] = useState(false)

  // Page design & QR layout
  const [templateFile,    setTemplateFile]    = useState(null)
  const [templatePreview, setTemplatePreview] = useState(null)
  const [passW,           setPassW]           = useState(90)
  const [passH,           setPassH]           = useState(130)
  const [qrX,             setQrX]             = useState(28)
  const [qrY,             setQrY]             = useState(56)
  const [qrSize,          setQrSize]          = useState(36)
  const [showInfoOverlay, setShowInfoOverlay] = useState(true)
  const [infoX,           setInfoX]           = useState(8)
  const [infoY,           setInfoY]           = useState(12)
  const [textColor,       setTextColor]       = useState('#ffffff')

  const [generating, setGenerating] = useState(false)
  const [error,      setError]      = useState(null)

  useEffect(() => {
    getAdminEvents()
      .then((list) => {
        setEvents(list || [])
        if (list?.length > 0) setEventName(list[0].name)
      })
      .catch(console.error)
  }, [])

  const activeTypeMeta = PASS_TYPES.find(t => t.value === passType) || PASS_TYPES[0]
  const resolvedPassType = passType === 'Custom' ? (customType.trim() || 'Event Pass') : passType

  function handleTemplateChange(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setTemplateFile(file)
    const url = URL.createObjectURL(file)
    setTemplatePreview(url)
  }

  function applyPreset(p) {
    setPassW(p.w)
    setPassH(p.h)
    setQrX(p.qrX)
    setQrY(p.qrY)
    setQrSize(p.qrSize)
    setInfoX(p.infoX)
    setInfoY(p.infoY)
  }

  function buildCurrentPassObj() {
    return {
      passId:       passId.trim() || makePassId(passes.length + 1),
      passType:     resolvedPassType,
      eventName:    eventName.trim(),
      holderName:   holderName.trim(),
      organization: organization.trim(),
      roleOrStall:  roleOrStall.trim(),
      phone:        phone.trim(),
      reentryAllowed,
    }
  }

  function handleAddToBatch(e) {
    e.preventDefault()
    setError(null)
    if (!holderName.trim()) {
      setError('Please enter the pass holder name.')
      return
    }
    const newPass = buildCurrentPassObj()
    const nextList = [...passes, newPass]
    setPasses(nextList)
    setHolderName('')
    setOrganization('')
    setRoleOrStall('')
    setPhone('')
    setPassId(makePassId(nextList.length + 1))
  }

  function handleRemovePass(idx) {
    setPasses(prev => prev.filter((_, i) => i !== idx))
  }

  async function handleDownload(downloadMode = 'combined') {
    setError(null)
    const listToGenerate = passes.length > 0 ? passes : (holderName.trim() ? [buildCurrentPassObj()] : [])
    if (listToGenerate.length === 0) {
      setError('Add at least one pass (or fill in Holder Name) before generating.')
      return
    }

    setGenerating(true)
    try {
      const selectedEv = events.find(ev => ev.name === eventName)
      const fd = new FormData()
      fd.append('passes', JSON.stringify(listToGenerate))
      if (selectedEv?.id) fd.append('eventId', selectedEv.id)
      fd.append('passW', String(passW))
      fd.append('passH', String(passH))
      fd.append('qrX', String(qrX))
      fd.append('qrY', String(qrY))
      fd.append('qrSize', String(qrSize))
      fd.append('showInfoOverlay', String(showInfoOverlay))
      fd.append('infoX', String(infoX))
      fd.append('infoY', String(infoY))
      fd.append('textColor', textColor)
      fd.append('downloadMode', downloadMode)
      if (templateFile) fd.append('template', templateFile)

      const { blobUrl, filename } = await generateEventPassFile(fd, downloadMode)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000)
    } catch (err) {
      setError(err.message)
    } finally {
      setGenerating(false)
    }
  }

  // Preview aspect ratio calculation
  const previewBox = useRef(null)
  const [previewMaxW,setPreviewMaxW]=useState(320)
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setPreviewMaxW(Math.min(320,Math.floor(entry.contentRect.width))))
    observer.observe(previewBox.current)
    return ()=>observer.disconnect()
  },[])
  const aspect = Number(passH) / Math.max(1, Number(passW))
  const previewW = previewMaxW
  const previewH = Math.round(previewMaxW * aspect)
  const qrPreviewPx = Math.round((Number(qrSize) / Math.max(1, Number(passW))) * previewW)

  return (
    <div className="admin-form-page" style={{ padding: '36px 40px', maxWidth: '1400px' }}>
      {/* Header */}
      <div style={{ marginBottom: '28px' }}>
        <p style={{
          color: 'var(--gray-mid)', fontSize: '11px', fontWeight: '600',
          letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px',
        }}>
          Accreditation &amp; Passes
        </p>
        <h1 style={{
          fontFamily: 'var(--font-display)', fontSize: '40px',
          letterSpacing: '3px', color: 'var(--white)', lineHeight: '1',
        }}>
          EVENT PASS GENERATOR
        </h1>
        <p style={{ color: 'var(--gray-mid)', fontSize: '13px', marginTop: '8px' }}>
          Create Vendor, Management, Media, and Crew passes with your custom page design and an embedded QR code storing full pass details.
        </p>
      </div>

      {error && (
        <div style={{
          background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)',
          color: '#f87171', borderRadius: '10px', padding: '12px 16px', marginBottom: '20px', fontSize: '13px',
        }}>
          ⚠️ {error}
        </div>
      )}

      <div className="split-workspace" style={{ display: 'grid', gridTemplateColumns: 'minmax(340px, 1.2fr) minmax(300px, 1fr)', gap: '24px', alignItems: 'start' }}>

        {/* LEFT: Pass Details + Design Settings */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

          {/* Card 1: Pass Info */}
          <form onSubmit={handleAddToBatch} style={{
            background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.06)',
            borderRadius: '14px', padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px',
          }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '18px', letterSpacing: '2px', color: 'var(--gold)' }}>
              1. PASS INFORMATION
            </h2>

            {/* Pass Type Pills */}
            <div>
              <label style={labelStyle}>Pass Type *</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {PASS_TYPES.map(t => {
                  const active = passType === t.value
                  return (
                    <button
                      type="button"
                      key={t.value}
                      onClick={() => setPassType(t.value)}
                      style={{
                        padding: '7px 12px', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: active ? '700' : '500',
                        background: active ? 'rgba(245,158,11,0.15)' : 'var(--black-3)',
                        border: active ? '1px solid var(--gold)' : '1px solid rgba(255,255,255,0.08)',
                        color: active ? 'var(--gold)' : 'var(--gray-light)',
                      }}
                    >
                      {t.icon} {t.value}
                    </button>
                  )
                })}
              </div>
              {passType === 'Custom' && (
                <input
                  className="input"
                  placeholder="Enter custom pass type (e.g. Backstage Pass)"
                  value={customType}
                  onChange={e => setCustomType(e.target.value)}
                  style={{ width: '100%', marginTop: '10px' }}
                />
              )}
            </div>

            {/* Event */}
            <div className="compact-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={labelStyle}>Event</label>
                <select
                  className="input"
                  value={eventName}
                  onChange={e => setEventName(e.target.value)}
                  style={{ width: '100%' }}
                >
                  {events.map(ev => (
                    <option key={ev.id} value={ev.name}>{ev.name}</option>
                  ))}
                  <option value="">Other / Custom</option>
                </select>
              </div>
              <div>
                <label style={labelStyle}>Pass Serial ID</label>
                <input
                  className="input"
                  value={passId}
                  onChange={e => setPassId(e.target.value)}
                  placeholder="PASS-2026-001"
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            {/* Holder Name & Organization */}
            <div className="compact-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={labelStyle}>Person Name *</label>
                <input
                  className="input"
                  value={holderName}
                  onChange={e => setHolderName(e.target.value)}
                  placeholder="e.g. Bilal Ahmed"
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={labelStyle}>{activeTypeMeta.orgLabel}</label>
                <input
                  className="input"
                  value={organization}
                  onChange={e => setOrganization(e.target.value)}
                  placeholder="e.g. Tandoori House / Geo News"
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            {/* Role / Stall & Phone */}
            <div className="compact-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={labelStyle}>{activeTypeMeta.roleLabel}</label>
                <input
                  className="input"
                  value={roleOrStall}
                  onChange={e => setRoleOrStall(e.target.value)}
                  placeholder="e.g. Stall #4 / Cameraman"
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={labelStyle}>Phone (optional)</label>
                <input
                  className="input"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="e.g. 0300-1234567"
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: 'var(--gray-light)', cursor: 'pointer' }}>
              <input type="checkbox" checked={reentryAllowed} onChange={e => setReentryAllowed(e.target.checked)} />
              Allow Multiple Re-Entries (for Crew / Management / Vendors)
            </label>

            <button type="submit" className="btn-gold" style={{ alignSelf: 'flex-start', padding: '10px 18px', fontSize: '13px' }}>
              + Add Pass to Batch ({passes.length})
            </button>
          </form>

          {/* Card 2: Page Design & QR Placement */}
          <div style={{
            background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.06)',
            borderRadius: '14px', padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px',
          }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '18px', letterSpacing: '2px', color: 'var(--gold)' }}>
              2. PAGE DESIGN &amp; QR CODE LAYOUT
            </h2>

            {/* Upload custom design */}
            <div>
              <label style={labelStyle}>Upload Pass Page Design (PNG / JPG — optional)</label>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleTemplateChange} style={{ color: 'var(--gray-light)', fontSize: '12px' }} />
                {templatePreview && (
                  <button
                    type="button"
                    onClick={() => { setTemplateFile(null); setTemplatePreview(null) }}
                    style={{
                      background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)',
                      color: '#f87171', fontSize: '11px', padding: '4px 10px', borderRadius: '6px', cursor: 'pointer',
                    }}
                  >
                    Remove Design
                  </button>
                )}
              </div>
            </div>

            {/* Size presets */}
            <div>
              <label style={labelStyle}>Size Presets</label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {SIZE_PRESETS.map(p => (
                  <button
                    type="button"
                    key={p.label}
                    onClick={() => applyPreset(p)}
                    style={{
                      background: 'var(--black-3)', border: '1px solid rgba(255,255,255,0.1)',
                      color: 'var(--gray-light)', fontSize: '11px', padding: '6px 10px', borderRadius: '6px', cursor: 'pointer',
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Dimensions & QR floats */}
            <div className="compact-fields" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '10px' }}>
              <div>
                <label style={labelStyle}>Width (mm)</label>
                <input className="input" type="number" step="0.1" value={passW} onChange={e => setPassW(e.target.value)} style={{ width: '100%' }} />
              </div>
              <div>
                <label style={labelStyle}>Height (mm)</label>
                <input className="input" type="number" step="0.1" value={passH} onChange={e => setPassH(e.target.value)} style={{ width: '100%' }} />
              </div>
              <div>
                <label style={labelStyle}>QR X (%)</label>
                <input className="input" type="number" step="0.1" min="0" max="100" value={qrX} onChange={e => setQrX(e.target.value)} style={{ width: '100%' }} />
              </div>
              <div>
                <label style={labelStyle}>QR Y (%)</label>
                <input className="input" type="number" step="0.1" min="0" max="100" value={qrY} onChange={e => setQrY(e.target.value)} style={{ width: '100%' }} />
              </div>
              <div>
                <label style={labelStyle}>QR Size (mm)</label>
                <input className="input" type="number" step="0.1" min="8" max="100" value={qrSize} onChange={e => setQrSize(e.target.value)} style={{ width: '100%' }} />
              </div>
            </div>

            {/* Info overlay options */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--white)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={showInfoOverlay}
                  onChange={e => setShowInfoOverlay(e.target.checked)}
                  style={{ accentColor: 'var(--gold)', width: '15px', height: '15px' }}
                />
                Print Pass Info Text on Design
              </label>

              {showInfoOverlay && templatePreview && (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ color: 'var(--gray-mid)', fontSize: '11px' }}>Text X%:</span>
                    <input className="input" type="number" step="0.5" value={infoX} onChange={e => setInfoX(e.target.value)} style={{ width: '70px', padding: '4px 8px' }} />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ color: 'var(--gray-mid)', fontSize: '11px' }}>Text Y%:</span>
                    <input className="input" type="number" step="0.5" value={infoY} onChange={e => setInfoY(e.target.value)} style={{ width: '70px', padding: '4px 8px' }} />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ color: 'var(--gray-mid)', fontSize: '11px' }}>Text Color:</span>
                    <input type="color" value={textColor} onChange={e => setTextColor(e.target.value)} style={{ width: '32px', height: '26px', border: 'none', background: 'transparent', cursor: 'pointer' }} />
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Batch Queue */}
          {passes.length > 0 && (
            <div style={{
              background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '14px', padding: '20px',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '16px', letterSpacing: '1.5px', color: 'var(--white)' }}>
                  PASS BATCH QUEUE ({passes.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setPasses([])}
                  style={{ background: 'transparent', border: 'none', color: '#f87171', fontSize: '12px', cursor: 'pointer' }}
                >
                  Clear All
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '240px', overflowY: 'auto' }}>
                {passes.map((p, idx) => (
                  <div key={idx} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    background: 'var(--black-3)', borderRadius: '8px', padding: '10px 14px',
                    border: '1px solid rgba(255,255,255,0.06)',
                  }}>
                    <div>
                      <span style={{
                        background: 'rgba(245,158,11,0.15)', color: 'var(--gold)',
                        fontSize: '10px', fontWeight: '700', padding: '2px 8px', borderRadius: '10px', marginRight: '8px',
                      }}>
                        {p.passType}
                      </span>
                      <strong style={{ color: 'var(--white)', fontSize: '13px' }}>{p.holderName}</strong>
                      {p.organization && <span style={{ color: 'var(--gray-mid)', fontSize: '12px' }}> · {p.organization}</span>}
                      <span style={{ color: 'var(--gray-dark)', fontSize: '11px', marginLeft: '8px' }}>({p.passId})</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemovePass(idx)}
                      style={{ background: 'transparent', border: 'none', color: '#f87171', cursor: 'pointer', fontSize: '14px' }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT: Live Visual Preview + Download Buttons */}
        <div ref={previewBox} style={{
          background: 'var(--black-2)', border: '1px solid rgba(255,255,255,0.06)',
          borderRadius: '14px', padding: '24px', position: 'sticky', top: '24px',
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '18px',
        }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '18px', letterSpacing: '2px', color: 'var(--gold)', alignSelf: 'flex-start' }}>
            LIVE PASS PREVIEW
          </h2>

          {/* Preview Canvas */}
          <div style={{
            position: 'relative',
            width: `${previewW}px`,
            height: `${previewH}px`,
            borderRadius: '8px',
            overflow: 'hidden',
            background: '#0a0a0a',
            border: '1px solid rgba(255,255,255,0.15)',
            boxShadow: '0 12px 35px rgba(0,0,0,0.6)',
          }}>
            {templatePreview ? (
              <img src={templatePreview} alt="Pass design" style={{ width: '100%', height: '100%', objectFit: 'fill' }} />
            ) : (
              <>
                <div style={{ height: '5px', background: '#f59e0b' }} />
                <div style={{ background: '#111', padding: '8px', textAlign: 'center', color: '#f59e0b', fontWeight: '700', fontSize: '11px', letterSpacing: '2px' }}>
                  FAISALABAD TIMES
                </div>
              </>
            )}

            {/* Info Preview */}
            {(!templatePreview || showInfoOverlay) && (
              <div style={{
                position: 'absolute',
                left: templatePreview ? `${infoX}%` : '14px',
                top:  templatePreview ? `${infoY}%` : '44px',
                right: '14px',
                color: textColor,
              }}>
                <span style={{
                  display: 'inline-block', background: '#f59e0b', color: '#000',
                  fontSize: '9px', fontWeight: '800', padding: '3px 10px', borderRadius: '4px', marginBottom: '6px',
                }}>
                  {resolvedPassType.toUpperCase()}
                </span>
                <p style={{ fontWeight: '700', fontSize: '15px', lineHeight: 1.2 }}>
                  {holderName || passes[0]?.holderName || 'Holder Name'}
                </p>
                <p style={{ color: '#f59e0b', fontWeight: '600', fontSize: '11px', marginTop: '3px' }}>
                  {organization || passes[0]?.organization || 'Vendor / Organization'}
                </p>
                {(roleOrStall || passes[0]?.roleOrStall) && (
                  <p style={{ fontSize: '10px', opacity: 0.85, marginTop: '2px' }}>
                    {roleOrStall || passes[0]?.roleOrStall}
                  </p>
                )}
              </div>
            )}

            {/* QR Placeholder Preview */}
            <div style={{
              position: 'absolute',
              left: `${qrX}%`,
              top:  `${qrY}%`,
              width:  `${qrPreviewPx}px`,
              height: `${qrPreviewPx}px`,
              background: '#ffffff',
              borderRadius: '4px',
              padding: '3px',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 2px 8px rgba(0,0,0,0.4)',
            }}>
              <div style={{
                width: '100%', height: '100%',
                border: '2px dashed #111',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: '#111', fontSize: '9px', fontWeight: '800', textAlign: 'center',
              }}>
                QR DATA
              </div>
            </div>
          </div>

          <p style={{ color: 'var(--gray-mid)', fontSize: '11px', textAlign: 'center', lineHeight: 1.5 }}>
            QR embeds: Pass ID, Type ({resolvedPassType}), Holder Name, Vendor/Org, Role &amp; Event — scannable in Gate Scanner &amp; any QR app.
          </p>

          {/* Action buttons */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%' }}>
            <button
              type="button"
              disabled={generating}
              onClick={() => handleDownload('combined')}
              className="btn-gold"
              style={{ width: '100%', padding: '12px', fontSize: '13px', opacity: generating ? 0.6 : 1 }}
            >
              {generating ? '⏳ Generating…' : `📥 Download Pass PDF (${passes.length > 0 ? passes.length : 1})`}
            </button>

            {passes.length > 1 && (
              <button
                type="button"
                disabled={generating}
                onClick={() => handleDownload('separate')}
                style={{
                  width: '100%', padding: '11px', fontSize: '13px', fontWeight: '600',
                  background: 'transparent', border: '1px solid rgba(245,158,11,0.45)',
                  color: 'var(--gold)', borderRadius: '8px', cursor: generating ? 'not-allowed' : 'pointer',
                }}
              >
                📦 Download Separate PDFs (.zip)
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  )
}

const labelStyle = {
  color: 'var(--gray-mid)',
  fontSize: '10px',
  fontWeight: '600',
  letterSpacing: '1px',
  textTransform: 'uppercase',
  display: 'block',
  marginBottom: '6px',
}
