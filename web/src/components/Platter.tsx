import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { engine } from '../audio/engine'
import { Spinner } from './Controls'

const BASE = (33.33 / 60) * Math.PI * 2       // 33⅓ rpm in rad/s
const IDLE = 0.35

interface Live { src: AudioBufferSourceNode; analyser: AnalyserNode; title: string }

/**
 * An interactive turntable. It spins on its own; grab it to scratch.
 * Press play and it plays a real Segue transition from the library,
 * the ring of bars around it is that audio's live spectrum, and
 * dragging the record bends the playback speed like vinyl.
 */
export function Platter() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const st = useRef({ angle: 0, vel: IDLE, dragging: false, lastA: 0, lastT: 0, playing: false, arm: 0, speed: 1, pitch: 0 })
  const [rpm, setRpm] = useState<33 | 45>(33)
  const [pitch, setPitch] = useState(0)
  const live = useRef<Live | null>(null)
  const [busy, setBusy] = useState(false)
  const [title, setTitle] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    let raf = 0, prev = performance.now()
    const freq = new Uint8Array(256)
    const draw = (now: number) => {
      const c = canvas.current
      if (!c) return
      const dt = Math.min(0.05, (now - prev) / 1000)
      prev = now
      const s = st.current
      const target = s.playing ? BASE * s.speed * (1 + s.pitch / 100) : IDLE
      if (!s.dragging) s.vel += (target - s.vel) * Math.min(1, dt * 2.2)
      s.angle += s.vel * dt
      s.arm += ((s.playing ? 1 : 0) - s.arm) * Math.min(1, dt * 3)
      const l = live.current
      if (l) {
        const rate = Math.max(0.05, Math.min(2.5, s.vel / BASE))
        l.src.playbackRate.setTargetAtTime(rate, engine().ctx.currentTime, 0.03)
        l.analyser.getByteFrequencyData(freq)
      } else freq.fill(0)

      const dpr = window.devicePixelRatio || 1
      const size = c.clientWidth
      if (c.width !== size * dpr) { c.width = size * dpr; c.height = size * dpr }
      const ctx = c.getContext('2d')!
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, size, size)
      const cx = size / 2, cy = size / 2, R = size * 0.36

      // spectrum ring
      const N = 120
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2 - Math.PI / 2
        const bin = Math.floor((i < N / 2 ? i : N - i) / (N / 2) * 140) + 2
        const idle = 0.08 + 0.05 * Math.sin(now / 600 + i * 0.4)
        const v = l ? (freq[bin] / 255) : idle
        const r1 = R * 1.12, r2 = r1 + 8 + v * size * 0.11
        ctx.strokeStyle = i % 2 ? '#ffb23f' : '#ff6b2c'
        ctx.globalAlpha = 0.35 + v * 0.65
        ctx.lineWidth = 3
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(cx + r1 * Math.cos(a), cy + r1 * Math.sin(a))
        ctx.lineTo(cx + r2 * Math.cos(a), cy + r2 * Math.sin(a))
        ctx.stroke()
      }
      ctx.globalAlpha = 1

      // platter rim + strobe dots
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.04, 0, Math.PI * 2); ctx.fillStyle = '#1a0d08'; ctx.fill()
      for (let i = 0; i < 90; i++) {
        const a = (i / 90) * Math.PI * 2 + s.angle * 0.999
        ctx.beginPath(); ctx.arc(cx + R * 1.0 * Math.cos(a), cy + R * 1.0 * Math.sin(a), 1.3, 0, Math.PI * 2)
        ctx.fillStyle = i % 2 ? '#5a3424' : '#c8642c'; ctx.fill()
      }
      // vinyl
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(s.angle)
      ctx.beginPath(); ctx.arc(0, 0, R * 0.95, 0, Math.PI * 2); ctx.fillStyle = '#0b0605'; ctx.fill()
      for (let r = R * 0.38; r < R * 0.94; r += 3.2) {
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2)
        ctx.strokeStyle = `rgba(255,190,140,${0.035 + ((r / 3.2) % 5 === 0 ? 0.04 : 0)})`; ctx.lineWidth = 1; ctx.stroke()
      }
      // light sheen sweeping across the grooves
      for (const off of [0, Math.PI]) {
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R * 0.94, -0.18 + off, 0.18 + off); ctx.closePath()
        ctx.fillStyle = 'rgba(255,200,150,0.06)'; ctx.fill()
      }
      // label
      ctx.beginPath(); ctx.arc(0, 0, R * 0.34, 0, Math.PI * 2); ctx.fillStyle = '#ff6b2c'; ctx.fill()
      ctx.beginPath(); ctx.arc(0, 0, R * 0.34, 0, Math.PI * 2); ctx.strokeStyle = '#ffb23f'; ctx.lineWidth = 2; ctx.stroke()
      const bars = [0.35, 0.65, 1, 0.55, 0.3]
      bars.forEach((h, i) => { ctx.fillStyle = '#140a06'; ctx.fillRect(-26 + i * 11, -R * 0.12 * h - 10, 6, R * 0.24 * h) })
      ctx.fillStyle = '#140a06'; ctx.font = `900 ${Math.round(R * 0.11)}px "Big Shoulders Display", sans-serif`; ctx.textAlign = 'center'
      ctx.fillText('SEGUE', 0, R * 0.2)
      ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fillStyle = '#f6e7d2'; ctx.fill()
      ctx.restore()

      // tonearm
      const px = cx + R * 1.18, py = cy - R * 0.95
      const armA = (-0.15 + s.arm * 0.42)
      ctx.save(); ctx.translate(px, py); ctx.rotate(armA)
      ctx.strokeStyle = '#e8d2b8'; ctx.lineWidth = 5; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-R * 0.1, R * 1.05); ctx.lineTo(-R * 0.28, R * 1.28); ctx.stroke()
      ctx.fillStyle = '#ff6b2c'; ctx.fillRect(-R * 0.34, R * 1.24, R * 0.12, 10)
      ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fillStyle = '#2a160e'; ctx.fill(); ctx.strokeStyle = '#c8642c'; ctx.lineWidth = 2; ctx.stroke()
      ctx.restore()

      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(raf); live.current?.src.stop() }
  }, [])

  const angleAt = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect()
    return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2))
  }
  const onDown = (e: React.PointerEvent) => {
    const s = st.current
    s.dragging = true; s.lastA = angleAt(e); s.lastT = performance.now(); s.vel = 0
    ;(e.target as Element).setPointerCapture(e.pointerId)
  }
  const onMove = (e: React.PointerEvent) => {
    const s = st.current
    if (!s.dragging) return
    const a = angleAt(e), t = performance.now()
    let d = a - s.lastA
    if (d > Math.PI) d -= Math.PI * 2
    if (d < -Math.PI) d += Math.PI * 2
    const dt = Math.max(1, t - s.lastT) / 1000
    s.angle += d
    s.vel = s.vel * 0.5 + (d / dt) * 0.5
    s.lastA = a; s.lastT = t
  }
  const onUp = () => { st.current.dragging = false }

  const toggle = async () => {
    const e = engine()
    await e.resume()
    if (live.current) {
      live.current.src.stop(); live.current = null
      st.current.playing = false; setPlaying(false)
      return
    }
    setBusy(true)
    try {
      const tracks = (await api.tracks()).filter(t => t.status === 'ready' && !t.is_preview).slice(0, 12)
      const pair = await api.bestPair(tracks.map(t => t.id))
      const r = await api.render({ a: pair.a, b: pair.b, cand_id: pair.cand_id })
      const buf = await e.fetchBuffer(r.url)
      const src = e.ctx.createBufferSource()
      src.buffer = buf
      const analyser = e.ctx.createAnalyser()
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = 0.75
      src.connect(analyser).connect(e.master)
      src.start(0, Math.max(0, r.lead - 6))
      src.onended = () => { if (live.current?.src === src) { live.current = null; st.current.playing = false; setPlaying(false) } }
      const ta = tracks.find(t => t.id === pair.a), tb = tracks.find(t => t.id === pair.b)
      const label = `${ta?.title ?? 'Song A'} into ${tb?.title ?? 'Song B'}, ${r.technique.name.toLowerCase()}`
      live.current = { src, analyser, title: label }
      setTitle(label)
      st.current.playing = true
      setPlaying(true)
    } catch (err) {
      setTitle(`Couldn't load a demo mix: ${(err as Error).message}`)
    } finally { setBusy(false) }
  }

  const speed = (r: 33 | 45) => { setRpm(r); st.current.speed = r === 45 ? 45 / 33.33 : 1 }
  return (
    <div className="platter">
      <div className="plinth">
        <canvas ref={canvas} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
        <div className="plinth-controls">
          <button className={`startstop ${playing ? 'on' : ''}`} onClick={toggle} disabled={busy}>
            {busy ? <Spinner /> : <><i />{playing ? 'Stop' : 'Start'}</>}
          </button>
          <div className="rpm">
            <button className={rpm === 33 ? 'on' : ''} onClick={() => speed(33)}>33</button>
            <button className={rpm === 45 ? 'on' : ''} onClick={() => speed(45)}>45</button>
          </div>
          <label className="plinth-pitch">
            <span>Pitch</span>
            <input type="range" min={-8} max={8} step={0.1} value={pitch} onChange={e => { const v = Number(e.target.value); setPitch(v); st.current.pitch = v }} onDoubleClick={() => { setPitch(0); st.current.pitch = 0 }} />
            <b className="num">{pitch >= 0 ? '+' : ''}{pitch.toFixed(1)}</b>
          </label>
          <span className="plinth-model">SEGUE DD1</span>
        </div>
      </div>
      {playing && title && <div className="platter-caption"><i className="live-dot" />{title}</div>}
    </div>
  )
}
