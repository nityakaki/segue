import { useEffect, useRef, useState } from 'react'
import { deckPositions, useStore } from '../store'
import { engine } from '../audio/engine'
import type { DeckId } from '../audio/engine'
import { COLORS, SECTION_COLORS, bands, drawBands, setupCanvas } from '../lib/waveform'
import type { Analysis, Candidate } from '../lib/types'

interface Marker { t: number; label: string; color: string; span?: number }

function markersFor(role: 'out' | 'in' | null, an: Analysis, cand: Candidate | undefined, beats: number, color: string): Marker[] {
  if (!cand || !role) return []
  const span = beats * an.beat_period * (role === 'in' ? cand.tempo_ratio : 1)
  return role === 'out'
    ? [{ t: cand.a_out, label: 'MIX OUT', color, span }]
    : [{ t: cand.b_in, label: 'MIX IN', color, span }]
}

function roleOf(trackId: string | null): 'out' | 'in' | null {
  const plan = useStore.getState().plan
  if (!plan || !trackId) return null
  return plan.a.id === trackId ? 'out' : plan.b.id === trackId ? 'in' : null
}

function useLoop(fn: () => void) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    let id = 0
    const tick = () => { ref.current(); id = requestAnimationFrame(tick) }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [])
}

function Lane({ deck, zoom }: { deck: DeckId; zoom: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; t: number } | null>(null)
  const trackId = useStore(s => s.deck[deck])
  const an = useStore(s => (trackId ? s.analyses[trackId] : undefined))

  useLoop(() => {
    const c = canvas.current
    if (!c) return
    const ctx = setupCanvas(c)
    if (!ctx) return
    const w = c.clientWidth, h = c.clientHeight
    ctx.clearRect(0, 0, w, h)
    const accent = deck === 'a' ? COLORS.a : COLORS.b
    if (!an) {
      ctx.fillStyle = 'rgba(255,255,255,0.18)'
      ctx.font = '500 12px Inter, system-ui'
      ctx.textAlign = 'center'
      ctx.fillText(`Load a track into deck ${deck.toUpperCase()}`, w / 2, h / 2 + 4)
      return
    }
    const s = useStore.getState()
    const pos = deckPositions()[deck] ?? 0
    const half = zoom / 2
    const t0 = pos - half, t1 = pos + half
    const x = (t: number) => ((t - t0) / (t1 - t0)) * w

    // section strip
    for (const sec of an.sections) {
      if (sec.end < t0 || sec.start > t1) continue
      ctx.fillStyle = SECTION_COLORS[sec.label]
      ctx.globalAlpha = 0.85
      ctx.fillRect(x(sec.start), 0, x(sec.end) - x(sec.start) - 1, 3)
      ctx.globalAlpha = 0.06
      ctx.fillRect(x(sec.start), 3, x(sec.end) - x(sec.start), h - 3)
      ctx.globalAlpha = 1
    }

    // transition region + markers
    const cand = s.plan?.candidates.find(c => c.id === s.selectedCand)
    const beats = s.plan ? (cand?.n_bars ?? 8) * 4 : 32
    const marks = markersFor(roleOf(trackId), an, cand, beats, accent)
    for (const m of marks) {
      if (m.span) {
        const g = ctx.createLinearGradient(x(m.t), 0, x(m.t + m.span), 0)
        g.addColorStop(0, `${m.color}38`)
        g.addColorStop(1, `${m.color}05`)
        ctx.fillStyle = g
        ctx.fillRect(x(m.t), 3, x(m.t + m.span) - x(m.t), h - 3)
      }
    }

    drawBands(ctx, bands(an), t0, t1, w, h - 4, true)

    // beat grid
    const firstBeat = Math.ceil((t0 - an.grid_offset) / an.beat_period)
    const phraseSet = new Set(an.phrases.map(p => p.toFixed(2)))
    for (let k = firstBeat; ; k++) {
      const bt = an.grid_offset + k * an.beat_period
      if (bt > t1) break
      if (bt < 0) continue
      const isBar = ((k - an.downbeat_phase) % 4 + 4) % 4 === 0
      const isPhrase = isBar && phraseSet.has(bt.toFixed(2))
      ctx.fillStyle = isPhrase ? COLORS.phrase : isBar ? COLORS.bar : COLORS.grid
      ctx.fillRect(Math.round(x(bt)), isPhrase ? 0 : h * 0.12, isPhrase ? 2 : 1, isPhrase ? h : h * 0.76)
    }

    for (const m of marks) {
      const mx = x(m.t)
      if (mx < -60 || mx > w + 60) continue
      ctx.fillStyle = m.color
      ctx.fillRect(mx - 1, 0, 3, h)
      ctx.font = '700 9.5px Inter, system-ui'
      const tw = ctx.measureText(m.label).width + 10
      ctx.beginPath()
      ctx.roundRect(mx + 3, 6, tw, 16, 3)
      ctx.fill()
      ctx.fillStyle = '#0a0b0f'
      ctx.textAlign = 'left'
      ctx.fillText(m.label, mx + 8, 17.5)
    }

    // playhead
    ctx.fillStyle = '#fff'
    ctx.shadowColor = accent
    ctx.shadowBlur = 10
    ctx.fillRect(w / 2 - 1, 0, 2, h)
    ctx.shadowBlur = 0
    ctx.beginPath()
    ctx.moveTo(w / 2 - 6, 0); ctx.lineTo(w / 2 + 6, 0); ctx.lineTo(w / 2, 7); ctx.fill()
  })

  const onDown = (e: React.PointerEvent) => {
    const s = useStore.getState()
    if (!an || s.transport.kind !== 'decks' || s.locked) return
    drag.current = { x: e.clientX, t: engine().decks[deck].position() }
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current || !canvas.current) return
    const secPerPx = zoom / canvas.current.clientWidth
    engine().decks[deck].seek(drag.current.t - (e.clientX - drag.current.x) * secPerPx)
  }
  const onUp = () => { drag.current = null }

  return (
    <canvas ref={canvas} className={`lane lane-${deck}`} onPointerDown={onDown} onPointerMove={onMove}
      onPointerUp={onUp} onPointerCancel={onUp} />
  )
}

function Overview({ deck }: { deck: DeckId }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const cacheRef = useRef<{ key: string; img: HTMLCanvasElement } | null>(null)
  const trackId = useStore(s => s.deck[deck])
  const an = useStore(s => (trackId ? s.analyses[trackId] : undefined))

  useLoop(() => {
    const c = canvas.current
    if (!c) return
    const ctx = setupCanvas(c)
    if (!ctx) return
    const w = c.clientWidth, h = c.clientHeight
    ctx.clearRect(0, 0, w, h)
    if (!an) return
    const dpr = window.devicePixelRatio || 1
    const key = `${trackId}:${w}x${h}`
    if (cacheRef.current?.key !== key) {
      const off = document.createElement('canvas')
      off.width = w * dpr; off.height = h * dpr
      const octx = off.getContext('2d')!
      octx.scale(dpr, dpr)
      for (const sec of an.sections) {
        octx.fillStyle = SECTION_COLORS[sec.label]
        octx.globalAlpha = 0.9
        octx.fillRect((sec.start / an.duration) * w, h - 3, ((sec.end - sec.start) / an.duration) * w - 1, 3)
      }
      octx.globalAlpha = 1
      drawBands(octx, bands(an), 0, an.duration, w, h - 4, false, 0.9)
      cacheRef.current = { key, img: off }
    }
    ctx.drawImage(cacheRef.current.img, 0, 0, w, h)
    const s = useStore.getState()
    const cand = s.plan?.candidates.find(c => c.id === s.selectedCand)
    const role = roleOf(trackId)
    if (cand && role) {
      const t = role === 'out' ? cand.a_out : cand.b_in
      ctx.fillStyle = deck === 'a' ? COLORS.a : COLORS.b
      ctx.fillRect((t / an.duration) * w - 1, 0, 2, h)
    }
    const pos = deckPositions()[deck] ?? 0
    ctx.fillStyle = 'rgba(10,11,15,0.55)'
    ctx.fillRect(0, 0, (pos / an.duration) * w, h - 3)
    ctx.fillStyle = '#fff'
    ctx.fillRect((pos / an.duration) * w - 1, 0, 2, h)
  })

  const onClick = (e: React.MouseEvent) => {
    const s = useStore.getState()
    if (!an || s.transport.kind !== 'decks' || s.locked) return
    const r = (e.target as HTMLElement).getBoundingClientRect()
    engine().decks[deck].seek(((e.clientX - r.left) / r.width) * an.duration)
  }
  return <canvas ref={canvas} className="overview" onClick={onClick} />
}

export function Waveforms() {
  const [zoom, setZoom] = useState(14)
  const onWheel = (e: React.WheelEvent) => {
    if (!e.altKey && !e.ctrlKey) return
    setZoom(z => Math.max(4, Math.min(48, z * (e.deltaY > 0 ? 1.12 : 0.89))))
  }
  return (
    <section className="waveforms" onWheel={onWheel}>
      <div className="wf-row">
        <div className="wf-tag tag-a">A</div>
        <div className="wf-stack"><Lane deck="a" zoom={zoom} /><Overview deck="a" /></div>
      </div>
      <div className="wf-row">
        <div className="wf-tag tag-b">B</div>
        <div className="wf-stack"><Lane deck="b" zoom={zoom} /><Overview deck="b" /></div>
      </div>
      <div className="wf-zoom">
        <button onClick={() => setZoom(z => Math.min(48, z * 1.25))} title="Zoom out">−</button>
        <span>{zoom.toFixed(0)}s</span>
        <button onClick={() => setZoom(z => Math.max(4, z / 1.25))} title="Zoom in">+</button>
      </div>
    </section>
  )
}
