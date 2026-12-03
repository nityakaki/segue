import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import { useAuth } from '../lib/auth'
import { api } from '../lib/api'
import { engine } from '../audio/engine'
import { bands } from '../lib/waveform'
import type { Analysis, LeaderRow, Track } from '../lib/types'
import { Shell } from '../components/Shell'
import { Artwork, KeyChip } from '../components/Deck'
import { Spinner } from '../components/Controls'

/* ----------------------------------------------------------------------------
 * DROP ZONE: a rhythm game charted automatically from Segue's own analysis.
 * Notes come from the song's beat grid and its 3-band energy: kicks on the low
 * band, snares on the mids (beats 2 and 4), hats on off-beat highs, and a big
 * DROP note on every phrase start. Same song + same difficulty = same chart.
 * -------------------------------------------------------------------------- */

type Diff = 'chill' | 'club' | 'peak'
interface Note { t: number; lane: number; hit?: 'perfect' | 'great' | 'good' | 'miss' }
const LANES = [
  { key: 'D', name: 'KICK', color: '#ff7a2f' },
  { key: 'F', name: 'SNARE', color: '#ff4f6d' },
  { key: 'J', name: 'HAT', color: '#ffc04a' },
  { key: 'K', name: 'DROP', color: '#9b6bff' },
]
const WINDOWS = { perfect: 0.05, great: 0.095, good: 0.145 }
const POINTS = { perfect: 300, great: 200, good: 100, miss: 0 }
const LEAD = 3.2          // seconds of countdown before the first note
const SPEED = 1.6         // seconds a note takes to fall the highway

function chart(an: Analysis, diff: Diff): { notes: Note[]; start: number; end: number } {
  const b = bands(an)
  const at = (arr: Uint8Array, t: number) => {
    const i = Math.round(t * b.fps)
    let m = 0
    for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < b.n && arr[k] > m) m = arr[k]
    return m / 255
  }
  // Play ~32 bars from the first big section (build or drop) so it starts with energy.
  const sec = an.sections.find(s => (s.label === 'build' || s.label === 'drop') && s.start > 8) ?? an.sections[Math.min(1, an.sections.length - 1)]
  const start = sec ? sec.start : an.bars[Math.floor(an.bars.length * 0.25)]
  const end = Math.min(an.duration - 2, start + 32 * 4 * an.beat_period)
  const phrases = new Set(an.phrases.map(p => p.toFixed(2)))
  const notes: Note[] = []
  for (let k = 0; k < an.beats.length; k++) {
    const t = an.beats[k]
    if (t < start - 0.01 || t > end) continue
    const beatInBar = ((k - an.downbeat_phase) % 4 + 4) % 4
    const isPhrase = beatInBar === 0 && phrases.has(t.toFixed(2))
    if (isPhrase && t > start + 0.1) { notes.push({ t, lane: 3 }); continue }
    const low = at(b.low, t), mid = at(b.mid, t), high = at(b.high, t + an.beat_period / 2)
    if (diff === 'chill') {
      if (beatInBar === 0 && low > 0.35) notes.push({ t, lane: 0 })
      else if (beatInBar === 2 && mid > 0.45) notes.push({ t, lane: 1 })
      continue
    }
    if (beatInBar % 2 === 0 && low > 0.35) notes.push({ t, lane: 0 })
    else if (beatInBar % 2 === 1 && mid > 0.4) notes.push({ t, lane: 1 })
    if (diff === 'peak' && high > 0.55 && k % 2 === 1) notes.push({ t: t + an.beat_period / 2, lane: 2 })
    if (diff === 'club' && high > 0.7 && beatInBar === 3) notes.push({ t: t + an.beat_period / 2, lane: 2 })
  }
  return { notes, start, end }
}

interface Result { points: number; accuracy: number; maxCombo: number; counts: Record<string, number>; grade: string }

function Game({ track, an, diff, onDone, onQuit }: { track: Track; an: Analysis; diff: Diff; onDone: (r: Result) => void; onQuit: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { notes, start, end } = useMemo(() => chart(an, diff), [an, diff])
  const st = useRef({ points: 0, combo: 0, maxCombo: 0, judge: '', judgeAt: 0, lanePress: [0, 0, 0, 0], counts: { perfect: 0, great: 0, good: 0, miss: 0 } as Record<string, number> })
  const [hud, setHud] = useState({ points: 0, combo: 0, mult: 1 })
  const done = useRef(false)

  useEffect(() => {
    const e = engine()
    let raf = 0
    const s = st.current
    const mult = () => Math.min(4, 1 + Math.floor(s.combo / 10))
    const judgeHit = (lane: number) => {
      const now = e.decks.a.position()
      s.lanePress[lane] = performance.now()
      let best: Note | null = null
      for (const n of notes) {
        if (n.lane !== lane || n.hit) continue
        const d = Math.abs(n.t - now)
        if (d <= WINDOWS.good && (!best || d < Math.abs(best.t - now))) best = n
        if (n.t - now > WINDOWS.good) break
      }
      if (!best) return
      const d = Math.abs(best.t - now)
      best.hit = d <= WINDOWS.perfect ? 'perfect' : d <= WINDOWS.great ? 'great' : 'good'
      s.counts[best.hit]++
      s.combo++
      s.maxCombo = Math.max(s.maxCombo, s.combo)
      s.points += POINTS[best.hit] * mult() * (best.lane === 3 ? 2 : 1)
      s.judge = best.hit.toUpperCase()
      s.judgeAt = performance.now()
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.repeat) return
      const lane = LANES.findIndex(l => l.key === ev.key.toUpperCase())
      if (lane >= 0) { ev.preventDefault(); judgeHit(lane) }
      if (ev.key === 'Escape') onQuit()
    }
    window.addEventListener('keydown', onKey)
    ;(window as unknown as { __hitLane: (l: number) => void }).__hitLane = judgeHit

    e.resume().then(() => {
      useStore.getState().resetMixer()
      e.decks.b.pause()
      e.decks.a.setRate(1)
      e.decks.a.seek(Math.max(0, start - LEAD))
      e.decks.a.play()
    })

    const draw = () => {
      const c = canvas.current
      if (!c) return
      const now = e.decks.a.position()
      // misses
      for (const n of notes) {
        if (!n.hit && now - n.t > WINDOWS.good) { n.hit = 'miss'; s.counts.miss++; s.combo = 0; s.judge = 'MISS'; s.judgeAt = performance.now() }
        if (n.t > now) break
      }
      const dpr = window.devicePixelRatio || 1
      const w = c.clientWidth, h = c.clientHeight
      if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr }
      const ctx = c.getContext('2d')!
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const hitY = h - 90
      const topW = w * 0.34, botW = w * 0.92
      const lx = (lane: number, y: number) => {
        const k = y / hitY
        const width = topW + (botW - topW) * Math.min(1.15, k)
        const left = (w - width) / 2
        return { x: left + (width / 4) * lane, lw: width / 4 }
      }
      // beat pulse
      const beatPhase = ((now - an.grid_offset) / an.beat_period) % 1
      const pulse = Math.max(0, 1 - beatPhase * 3)
      // highway
      for (let lane = 0; lane < 4; lane++) {
        const a = lx(lane, 0), b2 = lx(lane, hitY + 60)
        ctx.beginPath()
        ctx.moveTo(a.x, 0); ctx.lineTo(a.x + a.lw, 0); ctx.lineTo(b2.x + b2.lw, hitY + 60); ctx.lineTo(b2.x, hitY + 60); ctx.closePath()
        const pressed = performance.now() - s.lanePress[lane] < 120
        ctx.fillStyle = pressed ? `${LANES[lane].color}33` : lane % 2 ? 'rgba(255,140,60,0.035)' : 'rgba(255,140,60,0.06)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(255,170,110,0.16)'
        ctx.lineWidth = 1
        ctx.stroke()
      }
      // beat lines
      const firstBeat = Math.ceil((now - an.grid_offset) / an.beat_period)
      for (let k = firstBeat; ; k++) {
        const t = an.grid_offset + k * an.beat_period
        const y = hitY - ((t - now) / SPEED) * hitY
        if (y < 0) break
        const isBar = ((k - an.downbeat_phase) % 4 + 4) % 4 === 0
        const L = lx(0, y), R = lx(3, y)
        ctx.strokeStyle = isBar ? 'rgba(255,190,120,0.28)' : 'rgba(255,190,120,0.08)'
        ctx.lineWidth = isBar ? 2 : 1
        ctx.beginPath(); ctx.moveTo(L.x, y); ctx.lineTo(R.x + R.lw, y); ctx.stroke()
      }
      // hit line
      const L0 = lx(0, hitY), R0 = lx(3, hitY)
      ctx.fillStyle = `rgba(255,220,180,${0.35 + pulse * 0.5})`
      ctx.fillRect(L0.x, hitY - 2, R0.x + R0.lw - L0.x, 4)
      for (let lane = 0; lane < 4; lane++) {
        const p = lx(lane, hitY)
        const pressed = performance.now() - s.lanePress[lane] < 120
        ctx.beginPath(); ctx.arc(p.x + p.lw / 2, hitY, pressed ? 30 : 24, 0, Math.PI * 2)
        ctx.strokeStyle = LANES[lane].color; ctx.lineWidth = pressed ? 5 : 3; ctx.stroke()
        ctx.fillStyle = '#f6e7d2'; ctx.font = '700 15px "Barlow Condensed", sans-serif'; ctx.textAlign = 'center'
        ctx.fillText(LANES[lane].key, p.x + p.lw / 2, hitY + 6)
        ctx.fillStyle = 'rgba(246,231,210,0.5)'; ctx.font = '700 11px "Barlow Condensed", sans-serif'
        ctx.fillText(LANES[lane].name, p.x + p.lw / 2, hitY + 52)
      }
      // notes
      for (const n of notes) {
        const dt = n.t - now
        if (dt > SPEED) break
        if (n.hit && n.hit !== 'miss') continue
        const y = hitY - (dt / SPEED) * hitY
        if (y < -20 || y > h) continue
        const p = lx(n.lane, y)
        const scale = 0.45 + 0.55 * Math.min(1, y / hitY)
        const cx = p.x + p.lw / 2
        if (n.lane === 3) {
          ctx.fillStyle = n.hit === 'miss' ? '#5a3a4a' : LANES[3].color
          ctx.beginPath()
          ctx.moveTo(cx, y - 22 * scale); ctx.lineTo(cx + 22 * scale, y); ctx.lineTo(cx, y + 22 * scale); ctx.lineTo(cx - 22 * scale, y); ctx.closePath(); ctx.fill()
        } else {
          ctx.fillStyle = n.hit === 'miss' ? '#4a3330' : LANES[n.lane].color
          ctx.beginPath(); ctx.arc(cx, y, 17 * scale, 0, Math.PI * 2); ctx.fill()
          ctx.fillStyle = 'rgba(255,255,255,0.35)'
          ctx.beginPath(); ctx.arc(cx - 5 * scale, y - 5 * scale, 5 * scale, 0, Math.PI * 2); ctx.fill()
        }
      }
      // judgement
      const age = performance.now() - s.judgeAt
      if (s.judge && age < 500) {
        ctx.globalAlpha = 1 - age / 500
        ctx.fillStyle = s.judge === 'MISS' ? '#ff4f6d' : s.judge === 'PERFECT' ? '#ffc04a' : '#ff9a5a'
        ctx.font = `900 ${44 + (1 - age / 500) * 10}px "Big Shoulders Display", sans-serif`
        ctx.textAlign = 'center'
        ctx.fillText(s.judge, w / 2, hitY - 150)
        ctx.globalAlpha = 1
      }
      // countdown
      if (now < start) {
        ctx.fillStyle = '#f6e7d2'; ctx.font = '900 120px "Big Shoulders Display", sans-serif'; ctx.textAlign = 'center'
        ctx.fillText(String(Math.ceil(start - now)), w / 2, h / 2 - 40)
      }
      setHud(hh => (hh.points !== s.points || hh.combo !== s.combo ? { points: s.points, combo: s.combo, mult: mult() } : hh))
      if (now > end + 1.2 && !done.current) {
        done.current = true
        e.decks.a.pause()
        const total = notes.length || 1
        const acc = ((s.counts.perfect + s.counts.great * 0.75 + s.counts.good * 0.45) / total) * 100
        const grade = acc >= 95 ? 'S' : acc >= 85 ? 'A' : acc >= 70 ? 'B' : acc >= 55 ? 'C' : 'D'
        onDone({ points: s.points, accuracy: acc, maxCombo: s.maxCombo, counts: s.counts, grade })
        return
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('keydown', onKey); e.decks.a.pause() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="game">
      <div className="game-hud">
        <div className="gh-track"><Artwork src={track.artwork} seed={track.id} size={44} /><div><b>{track.title}</b><span>{track.artist}<i className="sep" />{diff.toUpperCase()}</span></div></div>
        <div className="gh-score"><span>Score</span><b className="num">{hud.points.toLocaleString()}</b></div>
        <div className="gh-combo"><span>Combo</span><b className="num">{hud.combo}</b><em>x{hud.mult}</em></div>
        <button className="btn ghost sm" onClick={onQuit}>Quit</button>
      </div>
      <canvas ref={canvas} className="game-canvas" />
      <div className="game-pads">
        {LANES.map((l, i) => (
          <button key={l.key} style={{ ['--c' as string]: l.color }} onPointerDown={() => (window as unknown as { __hitLane: (l: number) => void }).__hitLane?.(i)}>
            <b>{l.key}</b><span>{l.name}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function Play() {
  const tracks = useStore(s => s.tracks)
  const getAnalysis = useStore(s => s.getAnalysis)
  const refreshMe = useAuth(s => s.refresh)
  const pool = useMemo(() => tracks.filter(t => t.status === 'ready' && !t.is_preview && (t.duration ?? 0) > 100).sort((a, b) => (a.bpm ?? 0) - (b.bpm ?? 0)), [tracks])
  const [pick, setPick] = useState<Track | null>(null)
  const [diff, setDiff] = useState<Diff>('club')
  const [phase, setPhase] = useState<'menu' | 'loading' | 'play' | 'result'>('menu')
  const [an, setAn] = useState<Analysis | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [board, setBoard] = useState<LeaderRow[]>([])
  const [xp, setXp] = useState<number | null>(null)

  useEffect(() => { api.leaderboard('drop').then(setBoard).catch(() => {}) }, [])
  useEffect(() => { if (!pick && pool.length) setPick(pool[Math.floor(pool.length / 2)]) }, [pool, pick])

  const start = async () => {
    if (!pick) return
    setPhase('loading')
    const e = engine()
    await e.resume()
    const [buf, a] = await Promise.all([e.fetchBuffer(api.audioUrl(pick.id)), getAnalysis(pick.id)])
    e.mix.stop()
    e.decks.a.load(buf, pick.id)
    useStore.setState(s => ({ deck: { ...s.deck, a: pick.id }, plan: null }))
    setAn(a)
    setPhase('play')
  }

  const finish = async (r: Result) => {
    setResult(r)
    setPhase('result')
    const before = useAuth.getState().progress?.xp ?? 0
    try {
      const res = await api.saveGame('drop', r.accuracy, r.points)
      setBoard(res.leaderboard)
      setXp(res.xp - before)
      refreshMe()
    } catch { /* offline */ }
  }

  if (phase === 'play' && pick && an) {
    return <Shell theme="game"><Game track={pick} an={an} diff={diff} onDone={finish} onQuit={() => { engine().decks.a.pause(); setPhase('menu') }} /></Shell>
  }

  return (
    <Shell theme="game">
      <div className="play-page">
        <section className="play-hero">
          <div>
            <div className="kicker">Play</div>
            <h1>Drop Zone</h1>
            <p>A rhythm game charted live from Segue’s analysis of each song: kicks, snares and hats come from the beat grid and the low, mid and high bands, and every phrase change drops a big DROP note. Hit them on time and build your combo. Every run earns XP.</p>
          </div>
          <div className="play-keys">{LANES.map(l => <span key={l.key} style={{ ['--c' as string]: l.color }}><b>{l.key}</b>{l.name}</span>)}</div>
        </section>

        {phase === 'result' && result ? (
          <section className="play-result">
            <div className={`pr-grade g-${result.grade}`}>{result.grade}</div>
            <div className="pr-stats">
              <div><span>Score</span><b className="num">{result.points.toLocaleString()}</b></div>
              <div><span>Accuracy</span><b className="num">{result.accuracy.toFixed(1)}%</b></div>
              <div><span>Max combo</span><b className="num">{result.maxCombo}</b></div>
              <div><span>XP</span><b className="num">+{xp ?? '…'}</b></div>
            </div>
            <div className="pr-counts">
              {(['perfect', 'great', 'good', 'miss'] as const).map(k => <span key={k} className={k}>{k} <b className="num">{result.counts[k]}</b></span>)}
            </div>
            <div className="lactions"><button className="btn primary lg" onClick={start}>Play again</button><button className="btn ghost" onClick={() => setPhase('menu')}>Pick another song</button></div>
          </section>
        ) : (
          <section className="play-menu">
            <div className="pm-list">
              <div className="pm-head"><span>Song</span><span>BPM</span><span>Key</span></div>
              {pool.map(t => (
                <button key={t.id} className={`pm-row ${pick?.id === t.id ? 'on' : ''}`} onClick={() => setPick(t)}>
                  <Artwork src={t.artwork} seed={t.id} size={34} />
                  <span className="pm-title"><b>{t.title}</b><em>{t.artist ?? ''}</em></span>
                  <span className="num">{t.bpm?.toFixed(0)}</span>
                  <KeyChip code={t.camelot} />
                </button>
              ))}
            </div>
            <div className="pm-side">
              <div className="pm-diff">
                {([['chill', 'Chill', 'Kick and snare on the main beats'], ['club', 'Club', 'Every kick and snare'], ['peak', 'Peak time', 'Plus the off-beat hats']] as [Diff, string, string][]).map(([k, l, d]) => (
                  <button key={k} className={diff === k ? 'on' : ''} onClick={() => setDiff(k)}><b>{l}</b><span>{d}</span></button>
                ))}
              </div>
              <button className="btn primary lg block" onClick={start} disabled={!pick || phase === 'loading'}>{phase === 'loading' ? <Spinner /> : `Play ${pick ? '“' + pick.title.slice(0, 26) + (pick.title.length > 26 ? '…' : '') + '”' : ''}`}</button>
              <div className="board">
                <div className="board-head">Leaderboard</div>
                {board.length ? board.map((r, i) => (
                  <div key={i} className="board-row"><span className="num">{String(i + 1).padStart(2, '0')}</span><b>{r.name}</b><em className="num">{r.points?.toLocaleString()}</em></div>
                )) : <div className="muted small">No scores yet. Be the first.</div>}
              </div>
            </div>
          </section>
        )}
      </div>
    </Shell>
  )
}
