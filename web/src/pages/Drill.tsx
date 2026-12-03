import { useEffect, useMemo, useRef, useState } from 'react'
import { navigate } from '../lib/router'
import { useAuth } from '../lib/auth'
import { api } from '../lib/api'
import { DRILLS } from '../lib/lessons'
import { useStore } from '../store'
import { engine } from '../audio/engine'
import { keyCompat } from '../lib/harmony'
import { bands, drawBands, setupCanvas } from '../lib/waveform'
import type { Analysis, Track } from '../lib/types'
import { Shell } from '../components/Shell'
import { Spinner } from '../components/Controls'
import { Artwork, PhaseMeter } from '../components/Deck'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

function useFullTracks() {
  const tracks = useStore(s => s.tracks)
  return useMemo(() => tracks.filter(t => t.status === 'ready' && !t.is_preview && (t.duration ?? 0) > 90), [tracks])
}

async function loadA(t: Track): Promise<Analysis> {
  const e = engine()
  await e.resume()
  const s = useStore.getState()
  const [buf, an] = await Promise.all([e.fetchBuffer(api.audioUrl(t.id)), s.getAnalysis(t.id)])
  e.mix.stop(); e.decks.b.pause()
  e.decks.a.load(buf, t.id)
  useStore.setState(st => ({ deck: { ...st.deck, a: t.id }, plan: null }))
  s.resetMixer()
  return an
}

async function save(drill: string, score: number) {
  try { await api.saveDrill(drill, score); useAuth.getState().refresh() } catch { /* offline */ }
}

function Result({ score, children, onAgain }: { score: number; children?: React.ReactNode; onAgain: () => void }) {
  const r = 70, c = 2 * Math.PI * r
  return (
    <div className="drill-result">
      <div className="dr-ring">
        <svg viewBox="0 0 170 170"><circle cx="85" cy="85" r={r} className="sr-bg" /><circle cx="85" cy="85" r={r} className="sr-fg" strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)} /></svg>
        <b className="num">{Math.round(score)}</b>
      </div>
      <div className="dr-body">
        {children}
        <div className="lactions">
          <button className="btn primary lg" onClick={onAgain}>Go again</button>
          <button className="btn ghost" onClick={() => navigate('/practice')}>Back to Practice</button>
        </div>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ Find the one

function BeatTap() {
  const pool = useFullTracks()
  const [phase, setPhase] = useState<'intro' | 'loading' | 'listen' | 'tap' | 'done'>('intro')
  const [beat, setBeat] = useState(0)
  const [barsLeft, setBarsLeft] = useState(0)
  const [flash, setFlash] = useState(0)
  const [res, setRes] = useState<{ score: number; errs: number[]; hits: number; barLen: number } | null>(null)
  const taps = useRef<number[]>([])
  const run = useRef(0)
  const track = useRef<Track | null>(null)

  const start = async () => {
    const my = ++run.current
    if (!pool.length) return
    setPhase('loading'); setRes(null); taps.current = []
    const t = pool[Math.floor(Math.random() * pool.length)]
    track.current = t
    const an = await loadA(t)
    const e = engine()
    const i0 = Math.floor(an.bars.length * (0.25 + Math.random() * 0.3))
    const startBar = an.bars[i0]
    e.decks.a.seek(Math.max(0, startBar - an.beat_period * 4))
    e.decks.a.play()
    const LISTEN = 2, TAP = 8
    const endT = an.bars[i0 + LISTEN + TAP] ?? startBar + (LISTEN + TAP) * 4 * an.beat_period
    const tapFrom = an.bars[i0 + LISTEN] - an.beat_period * 0.6
    setPhase('listen')
    while (run.current === my) {
      const p = e.decks.a.position()
      const k = (p - an.grid_offset) / an.beat_period
      const b = ((Math.floor(k) - an.downbeat_phase) % 4 + 4) % 4
      setBeat(b)
      if (p >= tapFrom) setPhase(ph => (ph === 'listen' ? 'tap' : ph))
      setBarsLeft(Math.max(0, Math.ceil((endT - p) / (4 * an.beat_period))))
      if (p >= endT + an.beat_period) break
      await sleep(16)
    }
    if (run.current !== my) return
    e.decks.a.pause()
    const bars = an.bars.slice(i0 + LISTEN - 1, i0 + LISTEN + TAP + 1)
    const errs = taps.current.filter(t => t >= tapFrom - 0.3).map(t => {
      const nearest = bars.reduce((best, b) => (Math.abs(b - t) < Math.abs(best - t) ? b : best), bars[0])
      return (t - nearest) * 1000
    })
    const good = errs.filter(x => Math.abs(x) < 250)
    const mean = good.length ? good.reduce((a, b) => a + Math.abs(b), 0) / good.length : 999
    const score = 100 * Math.exp(-((mean / 95) ** 2)) * Math.min(1, good.length / TAP) * (errs.length > TAP + 3 ? 0.7 : 1)
    setRes({ score, errs, hits: good.length, barLen: 4 * an.beat_period * 1000 })
    setPhase('done')
    save('beat-tap', score)
  }

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.code !== 'Space') return
      ev.preventDefault()
      if (phase === 'tap' || phase === 'listen') { taps.current.push(engine().decks.a.position()); setFlash(f => f + 1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase])
  useEffect(() => () => { run.current++; engine().decks.a.pause() }, [])

  const tap = () => { if (phase === 'tap' || phase === 'listen') { taps.current.push(engine().decks.a.position()); setFlash(f => f + 1) } }

  if (phase === 'done' && res) {
    const avg = res.errs.length ? res.errs.reduce((a, b) => a + b, 0) / res.errs.length : 0
    return (
      <Result score={res.score} onAgain={start}>
        <h2>{res.score >= 80 ? 'Locked in.' : res.score >= 55 ? 'Close. Keep counting.' : 'Count “1, 2, 3, 4” out loud.'}</h2>
        <p className="lp">You hit {res.hits} of 8 downbeats. On average you were <b>{Math.abs(avg).toFixed(0)} ms {avg >= 0 ? 'late' : 'early'}</b>.</p>
        <div className="tapdial">
          <svg viewBox="-110 -110 220 220">
            <circle r="90" className="td-ring" />
            <path d={`M ${90 * Math.sin(-0.35)} ${-90 * Math.cos(-0.35)} A 90 90 0 0 1 ${90 * Math.sin(0.35)} ${-90 * Math.cos(0.35)}`} className="td-zone" />
            <line x1="0" y1="-100" x2="0" y2="-78" className="td-one" />
            <text y="-60" className="td-label">the 1</text>
            {res.errs.map((er, i) => {
              const a = (er / res.barLen) * Math.PI * 2
              return <circle key={i} cx={90 * Math.sin(a)} cy={-90 * Math.cos(a)} r="6" className={Math.abs(er) < 60 ? 'td-hit good' : 'td-hit'} />
            })}
          </svg>
          <span>Each dot is a tap. Dots inside the glow were on the beat.</span>
        </div>
      </Result>
    )
  }

  return (
    <div className="drill-stage">
      {phase === 'intro' ? (
        <div className="drill-intro">
          <p className="lp">A song starts playing. For the first two bars the ring counts with you. Then it goes dark: keep tapping <b>Space</b> (or the ring) on every <b>1</b>, the first beat of each bar, for eight bars.</p>
          <button className="btn primary lg" onClick={start} disabled={!pool.length}>Start</button>
          {!pool.length && <p className="lp small">Add a full-length song to your library first.</p>}
        </div>
      ) : phase === 'loading' ? <div className="drill-intro"><Spinner size={22} /></div> : (
        <>
          <button className={`beatring ${phase}`} onClick={tap} key={flash}>
            {[0, 1, 2, 3].map(i => <span key={i} className={`seg s${i} ${phase === 'listen' && beat === i ? 'on' : ''}`} />)}
            <span className="br-core">
              <b>{phase === 'listen' ? beat + 1 : 'TAP'}</b>
              <em>{phase === 'listen' ? 'listen and count' : `${barsLeft} bars left`}</em>
            </span>
          </button>
          <p className="lp center">{phase === 'listen' ? 'Feel where the 1 lands…' : 'Now you: tap Space on every 1.'}</p>
          {track.current && <p className="drill-track">♪ {track.current.title}</p>}
        </>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ Phrase radar

function MiniWave({ an, t0, t1, marks }: { an: Analysis; t0: number; t1: number; marks: { t: number; cls: string }[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = setupCanvas(c)!
    const w = c.clientWidth, h = c.clientHeight
    ctx.clearRect(0, 0, w, h)
    drawBands(ctx, bands(an), t0, t1, w, h, true)
    for (const m of marks) {
      ctx.fillStyle = m.cls === 'truth' ? '#e6e8ff' : '#ff5edb'
      ctx.fillRect(((m.t - t0) / (t1 - t0)) * w - 1.5, 0, 3, h)
    }
  }, [an, t0, t1, marks])
  return <canvas ref={ref} className="miniwave" />
}

function PhraseRadar() {
  const pool = useFullTracks()
  const ROUNDS = 3
  const [round, setRound] = useState(0)
  const [phase, setPhase] = useState<'intro' | 'loading' | 'listen' | 'reveal' | 'done'>('intro')
  const [scores, setScores] = useState<number[]>([])
  const [reveal, setReveal] = useState<{ an: Analysis; truth: number; press: number | null; err: number | null; label: string } | null>(null)
  const ctxRef = useRef<{ an: Analysis; truth: number; label: string } | null>(null)
  const pressed = useRef<number | null>(null)
  const run = useRef(0)

  const play = async (r: number) => {
    const my = ++run.current
    setRound(r); setPhase('loading'); setReveal(null); pressed.current = null
    const t = pool[Math.floor(Math.random() * pool.length)]
    const an = await loadA(t)
    const secs = an.sections.filter((s, i) => i >= 2 && s.start < an.duration - 40 && s.label !== an.sections[i - 1].label)
    const sec = (secs.length ? secs : an.sections.slice(1))[Math.floor(Math.random() * Math.max(1, secs.length || an.sections.length - 1))]
    const truth = sec.start
    const lead = (4 + Math.floor(Math.random() * 5)) * 4 * an.beat_period
    const e = engine()
    e.decks.a.seek(Math.max(0, truth - lead))
    e.decks.a.play()
    ctxRef.current = { an, truth, label: sec.label }
    setPhase('listen')
    const deadline = truth + 10 * 4 * an.beat_period
    while (run.current === my && pressed.current === null && e.decks.a.position() < deadline) await sleep(30)
    if (run.current !== my) return
    finish()
  }

  const finish = () => {
    const c = ctxRef.current
    if (!c) return
    const e = engine()
    if (pressed.current === null) pressed.current = null
    const press = pressed.current
    setTimeout(() => e.decks.a.pause(), 900)
    const err = press === null ? null : (press - c.truth) / c.an.beat_period
    const sc = err === null ? 0 : 100 * Math.exp(-((Math.abs(err) / 2.2) ** 2))
    setScores(s => [...s, sc])
    setReveal({ an: c.an, truth: c.truth, press, err, label: c.label })
    setPhase('reveal')
  }

  const hit = () => { if (phase === 'listen' && pressed.current === null) pressed.current = engine().decks.a.position() }
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => { if (ev.code === 'Space') { ev.preventDefault(); hit() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  useEffect(() => () => { run.current++; engine().decks.a.pause() }, [])

  const total = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0
  useEffect(() => { if (phase === 'done') save('phrase', total) }, [phase]) // eslint-disable-line react-hooks/exhaustive-deps

  if (phase === 'done') return (
    <Result score={total} onAgain={() => { setScores([]); play(0) }}>
      <h2>{total >= 75 ? 'You hear structure like a DJ.' : 'Listen for the drums and bass changing.'}</h2>
      <p className="lp">DJs start the next song on a phrase change so the new section lands where the crowd expects it. Most dance music changes every 8 or 16 bars.</p>
    </Result>
  )

  return (
    <div className="drill-stage">
      {phase === 'intro' ? (
        <div className="drill-intro">
          <p className="lp">A song plays from somewhere in the middle. Press <b>Space</b> (or the radar) the moment you hear a <b>new section begin</b>: the drums change, the bass drops in, the vocal starts. Three rounds.</p>
          <button className="btn primary lg" onClick={() => play(0)} disabled={!pool.length}>Start</button>
        </div>
      ) : phase === 'loading' ? <div className="drill-intro"><Spinner size={22} /></div> : phase === 'listen' ? (
        <>
          <button className="radar" onClick={hit}><span className="rd-sweep" /><span className="rd-core"><b>NOW</b><em>when it changes</em></span></button>
          <p className="lp center">Round {round + 1} of {ROUNDS}, listening…</p>
        </>
      ) : reveal && (
        <div className="reveal">
          <h2>{reveal.err === null ? 'Missed it.' : Math.abs(reveal.err) < 1 ? 'Right on it!' : Math.abs(reveal.err) < 4 ? `${Math.abs(reveal.err).toFixed(1)} beats ${reveal.err > 0 ? 'late' : 'early'}` : `${Math.abs(reveal.err / 4).toFixed(1)} bars ${reveal.err > 0 ? 'late' : 'early'}`}</h2>
          <p className="lp">The {reveal.label} started at the white line{reveal.press !== null ? ', you pressed at the pink one' : ''}.</p>
          <MiniWave an={reveal.an} t0={reveal.truth - 12 * reveal.an.beat_period} t1={reveal.truth + 12 * reveal.an.beat_period}
            marks={[{ t: reveal.truth, cls: 'truth' }, ...(reveal.press !== null ? [{ t: reveal.press, cls: 'press' }] : [])]} />
          <div className="lactions">
            {round + 1 < ROUNDS ? <button className="btn primary lg" onClick={() => play(round + 1)}>Next round</button>
              : <button className="btn primary lg" onClick={() => setPhase('done')}>See score</button>}
          </div>
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ Key match

function CamelotWheel({ marks }: { marks: { code: string; cls: string; label?: string }[] }) {
  const pos = (code: string) => {
    const n = parseInt(code, 10), inner = code.endsWith('A')
    const a = ((n - 1) / 12) * Math.PI * 2 - Math.PI / 2 + Math.PI / 12 * 0
    const r = inner ? 62 : 94
    return { x: 120 + r * Math.cos(a), y: 120 + r * Math.sin(a) }
  }
  return (
    <svg viewBox="0 0 240 240" className="wheel">
      <circle cx="120" cy="120" r="110" className="wh-outer" />
      <circle cx="120" cy="120" r="78" className="wh-mid" />
      <circle cx="120" cy="120" r="46" className="wh-inner" />
      {Array.from({ length: 12 }, (_, i) => {
        const p = pos(`${i + 1}B`), q = pos(`${i + 1}A`)
        return (
          <g key={i}>
            <text x={p.x} y={p.y + 4} className="wh-code">{i + 1}B</text>
            <text x={q.x} y={q.y + 4} className="wh-code">{i + 1}A</text>
          </g>
        )
      })}
      {marks.map((m, i) => { const p = pos(m.code); return <circle key={i} cx={p.x} cy={p.y} r="15" className={`wh-mark ${m.cls}`} /> })}
    </svg>
  )
}

function KeyMatch() {
  const tracks = useStore(s => s.tracks)
  const ready = useMemo(() => tracks.filter(t => t.status === 'ready' && t.camelot), [tracks])
  const ROUNDS = 5
  const [round, setRound] = useState(0)
  const [q, setQ] = useState<{ anchor: Track; options: Track[] } | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [right, setRight] = useState(0)
  const [done, setDone] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)

  const next = () => {
    if (ready.length < 5) return
    const anchor = ready[Math.floor(Math.random() * ready.length)]
    const others = ready.filter(t => t.id !== anchor.id && t.camelot !== anchor.camelot)
    const good = others.filter(t => keyCompat(anchor.camelot, t.camelot).score >= 0.85)
    const bad = others.filter(t => keyCompat(anchor.camelot, t.camelot).score < 0.6)
    const shuffle = <T,>(a: T[]) => [...a].sort(() => Math.random() - 0.5)
    const options = shuffle([...(good.length ? [shuffle(good)[0]] : []), ...shuffle(bad).slice(0, good.length ? 3 : 4)]).slice(0, 4)
    setQ({ anchor, options }); setPicked(null)
  }
  useEffect(() => { if (!q && ready.length >= 5) next() }, [ready.length]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => audio.current?.pause(), [])

  const listen = (t: Track) => {
    audio.current?.pause()
    audio.current = new Audio(api.audioUrl(t.id))
    audio.current.currentTime = (t.duration ?? 60) * 0.4
    audio.current.volume = 0.8
    audio.current.play()
    setTimeout(() => audio.current?.pause(), 9000)
  }

  if (ready.length < 5) return <div className="drill-stage"><p className="lp">You need at least five songs in your library for this drill.</p></div>
  if (done) {
    const score = (right / ROUNDS) * 100
    return (
      <Result score={score} onAgain={() => { setRight(0); setRound(0); setDone(false); next() }}>
        <h2>{right}/{ROUNDS} correct</h2>
        <p className="lp">Neighbours on the Camelot wheel (one step around, or straight in/out between A and B) share most of their notes, so their melodies don't clash.</p>
      </Result>
    )
  }
  if (!q) return <div className="drill-stage"><Spinner /></div>
  const best = Math.max(...q.options.map(o => keyCompat(q.anchor.camelot, o.camelot).score))
  const choose = (t: Track) => {
    if (picked) return
    setPicked(t.id)
    if (keyCompat(q.anchor.camelot, t.camelot).score === best) setRight(r => r + 1)
    if (round + 1 >= ROUNDS) save('keys', ((right + (keyCompat(q.anchor.camelot, t.camelot).score === best ? 1 : 0)) / ROUNDS) * 100)
  }
  return (
    <div className="keymatch">
      <div className="km-left">
        <span className="kicker">Round {round + 1} of {ROUNDS}</span>
        <h2>Which song mixes in key after…</h2>
        <div className="km-anchor"><Artwork src={q.anchor.artwork} seed={q.anchor.id} size={56} /><div><b>{q.anchor.title}</b><span className="num">{q.anchor.camelot}</span></div><button className="btn ghost sm" onClick={() => listen(q.anchor)}>▶ Listen</button></div>
        <div className="km-options">
          {q.options.map(o => {
            const sc = keyCompat(q.anchor.camelot, o.camelot)
            const state = !picked ? '' : sc.score === best ? 'right' : picked === o.id ? 'wrong' : ''
            return (
              <div key={o.id} className={`km-opt ${state}`}>
                <button className="km-pick" onClick={() => choose(o)}><Artwork src={o.artwork} seed={o.id} size={40} /><span><b>{o.title}</b>{picked && <em>{o.camelot}<i className="sep" />{sc.label}</em>}</span></button>
                <button className="km-listen" onClick={() => listen(o)} title="Listen">▶</button>
              </div>
            )
          })}
        </div>
        {picked && <div className="lactions"><button className="btn primary lg" onClick={() => { if (round + 1 >= ROUNDS) setDone(true); else { setRound(r => r + 1); next() } }}>{round + 1 >= ROUNDS ? 'See score' : 'Next'}</button></div>}
      </div>
      <CamelotWheel marks={[{ code: q.anchor.camelot!, cls: 'anchor' }, ...(picked ? q.options.map(o => ({ code: o.camelot!, cls: keyCompat(q.anchor.camelot, o.camelot).score === best ? 'right' : 'other' })) : [])]} />
    </div>
  )
}

// ------------------------------------------------------------------ Beatmatch

function Beatmatch() {
  const pool = useFullTracks()
  const [phase, setPhase] = useState<'intro' | 'loading' | 'play' | 'done'>('intro')
  const [pitch, setPitch] = useState(0)
  const [, tick] = useState(0)
  const [res, setRes] = useState<{ score: number; secs: number; locked: boolean } | null>(null)
  const info = useRef<{ anA: Analysis; anB: Analysis; base: number; t0: number; lockSince: number | null } | null>(null)
  const run = useRef(0)
  const LIMIT = 60

  const start = async () => {
    const my = ++run.current
    setPhase('loading'); setRes(null)
    const e = engine()
    await e.resume()
    // Two full songs within 6% of each other in tempo (no half/double-time pairs).
    const close: [Track, Track][] = []
    for (const x of pool) for (const y of pool) {
      if (x.id !== y.id && x.bpm && y.bpm && Math.abs(x.bpm / y.bpm - 1) < 0.06) close.push([x, y])
    }
    const [ta, tb] = close.length ? close[Math.floor(Math.random() * close.length)] : [pool[0], pool[1]]
    const pair = { a: ta.id, b: tb.id }
    const s = useStore.getState()
    const [bufA, bufB, anA, anB] = await Promise.all([e.fetchBuffer(api.audioUrl(pair.a)), e.fetchBuffer(api.audioUrl(pair.b)), s.getAnalysis(pair.a), s.getAnalysis(pair.b)])
    if (run.current !== my) return
    e.mix.stop()
    e.decks.a.load(bufA, pair.a); e.decks.b.load(bufB, pair.b)
    useStore.setState({ deck: { a: pair.a, b: pair.b }, plan: null })
    s.resetMixer()
    const base = anA.bpm / anB.bpm
    const off = (Math.random() < 0.5 ? -1 : 1) * (0.025 + Math.random() * 0.03)
    e.decks.a.seek(anA.bars[Math.floor(anA.bars.length * 0.3)] ?? 30)
    e.decks.b.seek(anB.bars[Math.floor(anB.bars.length * 0.3)] ?? 30)
    e.decks.b.setRate(base * (1 + off))
    setPitch(+(((base * (1 + off)) - 1) * 100).toFixed(2))
    e.decks.a.play()
    e.decks.b.play(e.ctx.currentTime + anA.beat_period * (0.3 + Math.random() * 0.4))
    info.current = { anA, anB, base, t0: performance.now(), lockSince: null }
    setPhase('play')
    while (run.current === my) {
      await sleep(60)
      tick(x => x + 1)
      const i = info.current
      const bpmErr = Math.abs(i.anA.bpm * e.decks.a.rate - i.anB.bpm * e.decks.b.rate)
      const pa = ((e.decks.a.position() - i.anA.grid_offset) / i.anA.beat_period) % 1
      const pb = ((e.decks.b.position() - i.anB.grid_offset) / i.anB.beat_period) % 1
      const ms = Math.abs((((pb - pa + 1.5) % 1) - 0.5) * i.anA.beat_period * 1000)
      const locked = bpmErr < 0.2 && ms < 30
      i.lockSince = locked ? (i.lockSince ?? performance.now()) : null
      const secs = (performance.now() - i.t0) / 1000
      if ((i.lockSince && performance.now() - i.lockSince > 2000) || secs > LIMIT) {
        const ok = !!i.lockSince && performance.now() - i.lockSince > 2000
        const score = ok ? Math.max(40, Math.min(100, 100 - Math.max(0, secs - 15) * 1.4)) : Math.max(0, 35 - bpmErr * 12 - ms / 8)
        e.decks.a.pause(); e.decks.b.pause()
        setRes({ score, secs, locked: ok })
        setPhase('done')
        save('beatmatch', score)
        break
      }
    }
  }
  useEffect(() => () => { run.current++; engine().decks.a.pause(); engine().decks.b.pause() }, [])

  if (phase === 'done' && res) return (
    <Result score={res.score} onAgain={start}>
      <h2>{res.locked ? `Locked in ${res.secs.toFixed(1)} s` : 'Not locked this time'}</h2>
      <p className="lp">{res.locked ? 'That is beatmatching by ear: matching the tempo with the pitch fader, then lining up the kicks with nudges.' : 'First get the two BPM numbers equal with the pitch fader. Then hold nudge until the phase marker sits in the middle.'}</p>
    </Result>
  )
  if (phase !== 'play' || !info.current) return (
    <div className="drill-stage">
      <div className="drill-intro">
        <p className="lp">Two songs play together, but song B is running at the wrong speed and its kicks are out of line. Use the <b>pitch fader</b> to match its tempo to A, then hold <b>nudge</b> to slide its beats into place. Hold the lock for two seconds.</p>
        <button className="btn primary lg" onClick={start} disabled={phase === 'loading' || pool.length < 2}>{phase === 'loading' ? <Spinner /> : 'Start'}</button>
      </div>
    </div>
  )
  const e = engine()
  const i = info.current
  const bpmA = i.anA.bpm * e.decks.a.rate, bpmB = i.anB.bpm * e.decks.b.rate
  const secs = Math.max(0, LIMIT - (performance.now() - i.t0) / 1000)
  return (
    <div className="bm">
      <div className="bm-bpms">
        <div><span>Song A</span><b className="num">{bpmA.toFixed(2)}</b><em>BPM</em></div>
        <div className={`bm-diff ${Math.abs(bpmA - bpmB) < 0.2 ? 'ok' : ''}`}><span>Difference</span><b className="num">{(bpmB - bpmA >= 0 ? '+' : '') + (bpmB - bpmA).toFixed(2)}</b></div>
        <div><span>Song B</span><b className="num">{bpmB.toFixed(2)}</b><em>BPM</em></div>
        <div className="bm-time"><span>Time left</span><b className="num">{Math.ceil(secs)}</b></div>
      </div>
      <PhaseMeter />
      <div className="bm-controls">
        <button className="bm-nudge" onPointerDown={() => e.decks.b.nudge(-1)} onPointerUp={() => e.decks.b.nudge(0)} onPointerLeave={() => e.decks.b.nudge(0)}>◀<span>Nudge back</span></button>
        <label className="bm-pitch">
          <span>Song B pitch <b className="num">{pitch >= 0 ? '+' : ''}{pitch.toFixed(2)}%</b></span>
          <input type="range" min={-12} max={12} step={0.02} value={pitch} onChange={ev => { const v = Number(ev.target.value); setPitch(v); e.decks.b.setRate(1 + v / 100) }} />
        </label>
        <button className="bm-nudge" onPointerDown={() => e.decks.b.nudge(1)} onPointerUp={() => e.decks.b.nudge(0)} onPointerLeave={() => e.decks.b.nudge(0)}>▶<span>Nudge forward</span></button>
      </div>
      {i.lockSince && <div className="bm-locked">Locked. Hold it…</div>}
    </div>
  )
}

export function Drill({ id }: { id: string }) {
  const d = DRILLS.find(x => x.id === id) ?? DRILLS[0]
  return (
    <Shell theme="studio">
      <div className="drill-page">
        <button className="back" onClick={() => navigate('/practice')}>← Practice</button>
        <div className="drill-head"><span className="kicker">Drill</span><h1>{d.title}</h1></div>
        {d.id === 'beat-tap' ? <BeatTap /> : d.id === 'phrase' ? <PhraseRadar /> : d.id === 'beatmatch' ? <Beatmatch /> : <KeyMatch />}
      </div>
    </Shell>
  )
}
