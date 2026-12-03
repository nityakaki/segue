import { useEffect, useRef } from 'react'

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

interface KnobProps {
  value: number
  min?: number
  max?: number
  label: string
  color?: string
  ghost?: number
  disabled?: boolean
  onChange: (v: number) => void
  size?: number
  format?: (v: number) => string
  tour?: string
}

/** Rotary knob: drag up/down, double-click to reset to centre. */
export function Knob({ value, min = -1, max = 1, label, color = '#ff6b2c', ghost, disabled, onChange, size = 44, format, tour }: KnobProps) {
  const start = useRef<{ y: number; v: number } | null>(null)
  const range = max - min
  const toAngle = (v: number) => -135 + ((v - min) / range) * 270
  const center = min < 0 ? 0 : min
  const r = size / 2 - 4
  const c = size / 2
  const arc = (a0: number, a1: number) => {
    const p = (a: number) => [c + r * Math.sin((a * Math.PI) / 180), c - r * Math.cos((a * Math.PI) / 180)]
    const [x0, y0] = p(a0), [x1, y1] = p(a1)
    const large = Math.abs(a1 - a0) > 180 ? 1 : 0
    const sweep = a1 > a0 ? 1 : 0
    return `M ${x0} ${y0} A ${r} ${r} 0 ${large} ${sweep} ${x1} ${y1}`
  }
  const a = toAngle(value)
  const a0 = toAngle(center)
  const killed = min < 0 && value <= min + 0.02

  return (
    <div data-tour={tour} className={`knob ${disabled ? 'is-disabled' : ''}`} title={`${label}${format ? ': ' + format(value) : ''}`}>
      <svg width={size} height={size}
        onPointerDown={e => { if (disabled) return; start.current = { y: e.clientY, v: value }; (e.target as Element).setPointerCapture(e.pointerId) }}
        onPointerMove={e => { if (!start.current) return; onChange(clamp(start.current.v + ((start.current.y - e.clientY) / 140) * range, min, max)) }}
        onPointerUp={() => { start.current = null }}
        onDoubleClick={() => !disabled && onChange(center)}
        onWheel={e => { if (disabled) return; onChange(clamp(value - Math.sign(e.deltaY) * range * 0.04, min, max)) }}>
        <path d={arc(-135, 135)} className="knob-track" />
        {Math.abs(a - a0) > 0.5 && <path d={arc(Math.min(a, a0), Math.max(a, a0))} stroke={killed ? '#ff4d6d' : color} className="knob-val" />}
        {ghost !== undefined && (
          <circle cx={c + (r + 0.5) * Math.sin((toAngle(ghost) * Math.PI) / 180)} cy={c - (r + 0.5) * Math.cos((toAngle(ghost) * Math.PI) / 180)} r={3.2} className="ghost-dot" />
        )}
        <circle cx={c} cy={c} r={r - 6} className="knob-cap" />
        <line x1={c} y1={c} x2={c + (r - 8) * Math.sin((a * Math.PI) / 180)} y2={c - (r - 8) * Math.cos((a * Math.PI) / 180)} className="knob-pointer" />
      </svg>
      <span className="knob-label">{killed ? 'KILL' : label}</span>
    </div>
  )
}

interface FaderProps {
  value: number
  onChange: (v: number) => void
  color: string
  ghost?: number
  disabled?: boolean
  height?: number
  meter?: () => number
  tour?: string
}

export function Fader({ value, onChange, color, ghost, disabled, height = 118, meter, tour }: FaderProps) {
  const ref = useRef<HTMLDivElement>(null)
  const meterRef = useRef<HTMLDivElement>(null)
  const set = (clientY: number) => {
    const r = ref.current!.getBoundingClientRect()
    onChange(clamp(1 - (clientY - r.top - 8) / (r.height - 16), 0, 1))
  }
  useEffect(() => {
    if (!meter) return
    let id = 0
    let smooth = 0
    const tick = () => {
      const v = meter()
      smooth = Math.max(v, smooth * 0.9)
      if (meterRef.current) meterRef.current.style.transform = `scaleY(${clamp(smooth * 3.2, 0, 1)})`
      id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [meter])
  return (
    <div className="fader-wrap" style={{ height }} data-tour={tour}>
      {meter && <div className="meter"><div ref={meterRef} className="meter-fill" /></div>}
      <div ref={ref} className={`fader ${disabled ? 'is-disabled' : ''}`}
        onPointerDown={e => { if (disabled) return; (e.target as Element).setPointerCapture(e.pointerId); set(e.clientY) }}
        onPointerMove={e => { if (disabled || !(e.buttons & 1)) return; set(e.clientY) }}>
        <div className="fader-slot" />
        {[0, 0.25, 0.5, 0.75, 1].map(t => <div key={t} className="fader-tick" style={{ bottom: `calc(${t * 100}% * (1 - 16px / 100%) + 8px)` }} />)}
        {ghost !== undefined && <div className="fader-ghost" style={{ bottom: `calc(8px + (100% - 16px) * ${ghost})` }} />}
        <div className="fader-fill" style={{ height: `calc((100% - 16px) * ${value})`, background: color }} />
        <div className="fader-cap" style={{ bottom: `calc((100% - 16px) * ${value})`, boxShadow: `0 0 12px ${color}55` }} />
      </div>
    </div>
  )
}

export function Crossfader({ value, onChange, disabled }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const set = (x: number) => {
    const r = ref.current!.getBoundingClientRect()
    onChange(clamp(((x - r.left) / r.width) * 2 - 1, -1, 1))
  }
  return (
    <div ref={ref} className={`xfader ${disabled ? 'is-disabled' : ''}`}
      onPointerDown={e => { if (disabled) return; (e.target as Element).setPointerCapture(e.pointerId); set(e.clientX) }}
      onPointerMove={e => { if (disabled || !(e.buttons & 1)) return; set(e.clientX) }}
      onDoubleClick={() => !disabled && onChange(0)}>
      <div className="xfader-slot" />
      <div className="xfader-cap" style={{ left: `${(value + 1) * 50}%` }} />
    </div>
  )
}

export function Stars({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="stars">
      {[1, 2, 3, 4, 5].map(i => (
        <button key={i} className={i <= value ? 'on' : ''} onClick={() => onChange(i)} aria-label={`${i} stars`}>
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6L2.5 9.4l6.6-.8z" /></svg>
        </button>
      ))}
    </div>
  )
}

export function ScoreRing({ value, size = 72, color = '#ff6b2c', label }: { value: number; size?: number; color?: string; label?: string }) {
  const r = size / 2 - 5
  const circ = 2 * Math.PI * r
  return (
    <div className="score-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-bg" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke={color} className="ring-fg"
          strokeDasharray={circ} strokeDashoffset={circ * (1 - clamp(value, 0, 100) / 100)} />
      </svg>
      <div className="ring-text"><b>{Math.round(value)}</b>{label && <span>{label}</span>}</div>
    </div>
  )
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} />
}
