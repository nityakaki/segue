import { useCallback, useEffect, useRef, useState } from 'react'
import { navigate } from '../lib/router'
import { useAuth } from '../lib/auth'
import { ASSIST_INFO, LESSONS, practiceLesson } from '../lib/lessons'
import type { Lesson as LessonT } from '../lib/lessons'
import { api } from '../lib/api'
import { useStore } from '../store'
import { engine } from '../audio/engine'
import type { ChannelControls, DeckId } from '../audio/engine'
import { CONTROLS, CONTROL_LABEL, targetsAt } from '../lib/lanes'
import type { Assist, Control, GradeResult, RenderResult, TeacherPlan, Track } from '../lib/types'
import { Shell } from '../components/Shell'
import { Waveforms } from '../components/Waveforms'
import { Fader, Knob, ScoreRing, Spinner } from '../components/Controls'
import { Artwork, KeyChip } from '../components/Deck'
import { SongPicker } from '../components/SongPicker'
import { LanesDiagram } from '../components/PlanParts'
import { LiveLanes, useAutomation } from '../components/AutoDJ'
import { TraceChart } from '../components/Teacher'
import { Coach } from '../components/Coach'

type Step = 'songs' | 'watch' | 'setup' | 'play' | 'results'
const STEPS: { id: Step; label: string }[] = [
  { id: 'songs', label: 'Songs' }, { id: 'watch', label: 'Watch' }, { id: 'setup', label: 'Get ready' },
  { id: 'play', label: 'Your turn' }, { id: 'results', label: 'Results' },
]
const KEY: Record<string, keyof ChannelControls> = { vol: 'vol', low: 'low', mid: 'mid', high: 'high', filter: 'filter', echo: 'echo' }
const split = (c: Control) => [c[0] as DeckId, KEY[c.slice(2)]] as const

/** Set every control the learner isn't responsible for to its target. */
function automateOthers(lesson: LessonT, targets: Record<Control, number>) {
  const a: Partial<ChannelControls> = {}, b: Partial<ChannelControls> = {}
  for (const c of CONTROLS) {
    if (lesson.focus.includes(c)) continue
    const [d, k] = split(c)
    ;(d === 'a' ? a : b)[k] = targets[c]
  }
  useStore.getState().setControls(a, b)
}

// ------------------------------------------------------------------ big, simple controls

/* Keyboard as a second pair of hands: hold keys to turn knobs and slide faders,
 * several at once, the way you'd work a real controller with both hands. */
const KEYMAP: Partial<Record<Control, [string, string]>> = {
  a_vol: ['W', 'S'], a_filter: ['D', 'A'], a_low: ['R', 'F'],
  b_vol: ['I', 'K'], b_filter: ['L', 'J'], b_low: ['U', 'H'],
}
const RATE: Record<string, number> = { vol: 0.9, filter: 1.3, low: 1.6 }

function Keys({ k, label }: { k?: [string, string]; label?: string }) {
  if (!k) return null
  return <span className="keys">{k[0] && <kbd>{k[0]}</kbd>}{k[1] && <kbd>{k[1]}</kbd>}{label && <em>{label}</em>}</span>
}

function useDeckKeys(lesson: LessonT, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const held = new Set<string>()
    const down = (e: KeyboardEvent) => { if (!e.repeat) held.add(e.key.toUpperCase()) }
    const up = (e: KeyboardEvent) => held.delete(e.key.toUpperCase())
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    let last = performance.now(), raf = 0
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (held.size) {
        const st = useStore.getState()
        for (const [ctl, [inc, dec]] of Object.entries(KEYMAP) as [Control, [string, string]][]) {
          if (!lesson.focus.includes(ctl)) continue
          const dir = (held.has(inc) ? 1 : 0) - (held.has(dec) ? 1 : 0)
          if (!dir) continue
          const d = ctl[0] as DeckId, k = ctl.slice(2) as keyof ChannelControls
          const lo = k === 'vol' ? 0 : -1, hi = 1
          st.setControl(d, k, Math.max(lo, Math.min(hi, st.controls[d][k] + dir * RATE[k] * dt)))
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [lesson, enabled])
}

function BigControls({ lesson, ghost, onPlayB, bPlaying }: { lesson: LessonT; ghost: boolean; onPlayB?: () => void; bPlaying?: boolean }) {
  const c = useStore(s => s.controls)
  const g = useStore(s => s.ghost)
  const setControl = useStore(s => s.setControl)
  useDeckKeys(lesson, true)
  const show = (x: Control | 'b_play') => lesson.focus.includes(x)
  const gh = (x: Control) => (ghost && g ? g[x] : undefined)
  // Filters stay as two real knobs; the keyboard lets you turn both at once (see useDeckKeys).
  const linked = false
  const blend = Math.max(0, Math.min(1, c.a.filter / 0.85))
  const blendGhost = ghost && g && g.a_filter !== undefined ? Math.max(0, Math.min(1, g.a_filter / 0.85)) : undefined
  const hasA = show('a_vol') || show('a_low') || show('a_echo') || (show('a_filter') && !linked)
  const hasB = show('b_vol') || show('b_low') || (show('b_filter') && !linked) || (show('b_play') && !!onPlayB)
  const setBlend = (v: number) => useStore.getState().setControls({ filter: 0.85 * v }, { filter: -0.8 * (1 - v) })
  const col = (d: DeckId) => {
    const color = d === 'a' ? 'var(--a)' : 'var(--b)'
    const p = (k: string) => `${d}_${k}` as Control
    return (
      <div className={`bigcol bigcol-${d}`}>
        <div className="bc-title">{d === 'a' ? 'Song A playing' : 'Song B coming in'}</div>
        <div className="bc-controls">
          {show(p('low')) && <div className="bc-item"><Knob size={66} label="BASS" value={c[d].low} onChange={v => setControl(d, 'low', v)} color={color} ghost={gh(p('low'))} /><Keys k={KEYMAP[p('low')]} /></div>}
          {show(p('filter')) && !linked && <div className="bc-item"><Knob size={66} label="FILTER" value={c[d].filter} onChange={v => setControl(d, 'filter', v)} color={color} ghost={gh(p('filter'))} /><Keys k={KEYMAP[p('filter')]} /></div>}
          {d === 'a' && show('a_echo') && (
            <div className="bc-item">
              <button className={`bigecho ${c.a.echo > 0.5 ? 'on' : ''} ${ghost && g && (g.a_echo ?? 0) > 0.5 ? 'cue-me' : ''}`}
                onPointerDown={() => setControl('a', 'echo', 1)} onPointerUp={() => setControl('a', 'echo', 0)} onPointerLeave={() => c.a.echo > 0.5 && setControl('a', 'echo', 0)}>ECHO</button>
              <Keys k={['E', '']} label="hold" />
            </div>
          )}
          {show(p('vol')) && <div className="bc-item"><Fader height={170} value={c[d].vol} onChange={v => setControl(d, 'vol', v)} color={color} ghost={gh(p('vol'))} /><Keys k={KEYMAP[p('vol')]} /></div>}
          {d === 'b' && show('b_play') && onPlayB && (
            <div className="bc-item"><button className={`bigplay ${bPlaying ? 'on' : ''}`} onClick={onPlayB} disabled={bPlaying}>{bPlaying ? 'PLAYING' : 'PLAY B'}</button><span>or press Space</span></div>
          )}
        </div>
      </div>
    )
  }
  return (
    <div className="bigmixer" style={{ gridTemplateColumns: hasA && hasB ? '1fr 1fr' : '1fr' }}>
      {hasA && col('a')}{hasB && col('b')}
      <div className="keyhint">Two hands, like a real controller: hold the keys under each control to move it. You can hold several at once, e.g. <kbd>D</kbd> and <kbd>L</kbd> to sweep both filters together.</div>
      {linked && (
        <div className="filterblend">
          <div className="fb-ends"><span className="fb-a">Song A full</span><b>Filter blend</b><span className="fb-b">Song B full</span></div>
          <div className="fb-track" onPointerDown={e => {
            const el = e.currentTarget; el.setPointerCapture(e.pointerId)
            const set = (x: number) => { const r = el.getBoundingClientRect(); setBlend(Math.max(0, Math.min(1, (x - r.left) / r.width))) }
            set(e.clientX)
            el.onpointermove = ev => { if (ev.buttons & 1) set(ev.clientX) }
          }}>
            <div className="fb-fill" style={{ width: `${blend * 100}%` }} />
            {blendGhost !== undefined && <div className="fb-ghost" style={{ left: `${blendGhost * 100}%` }} />}
            <div className="fb-cap" style={{ left: `${blend * 100}%` }} />
          </div>
          <span className="fb-help">Drag right slowly: A gets thinner as B opens up. One move does both filters.</span>
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ steps

function SongSlot({ label, track, onClick }: { label: string; track?: Track; onClick: () => void }) {
  return (
    <button className="songslot" onClick={onClick}>
      <span className="ss-label">{label}</span>
      {track ? (
        <span className="ss-track"><Artwork src={track.artwork} seed={track.id} size={64} />
          <span><b>{track.title}</b><em>{track.artist ?? 'Unknown artist'}</em><span className="ss-meta"><span className="num">{track.bpm?.toFixed(0)} BPM</span> <KeyChip code={track.camelot} /></span></span>
        </span>
      ) : <span className="ss-empty">+ Choose a song</span>}
    </button>
  )
}

function Songs({ lesson, onReady }: { lesson: LessonT; onReady: (tp: TeacherPlan) => void }) {
  const tracks = useStore(s => s.tracks)
  const [a, setA] = useState<string | null>(useStore.getState().deck.a)
  const [b, setB] = useState<string | null>(useStore.getState().deck.b)
  const [picker, setPicker] = useState<'a' | 'b' | null>(null)
  const [busy, setBusy] = useState(false)
  const toast = useStore(s => s.toast)
  const ready = tracks.filter(t => t.status === 'ready')

  const pickForMe = async () => {
    setBusy(true)
    try {
      const r = await api.bestPair([...ready.filter(t => !t.is_preview), ...ready.filter(t => t.is_preview)].map(t => t.id))
      setA(r.a); setB(r.b)
    } catch (e) { toast((e as Error).message, 'error') } finally { setBusy(false) }
  }

  const go = async () => {
    if (!a || !b) return
    setBusy(true)
    try {
      const plan = await api.plan(a, b)
      const cand = plan.candidates[0]
      if (!cand) throw new Error('These two songs have no good moment to mix. Try another pair.')
      const tp = await api.teacherPlan({ a, b, cand_id: cand.id, technique: lesson.technique })
      const s = useStore.getState()
      await s.loadDeck('a', a)
      await s.loadDeck('b', b)
      useStore.setState({ plan, selectedCand: cand.id })
      onReady(tp)
    } catch (e) { toast((e as Error).message, 'error') } finally { setBusy(false) }
  }

  return (
    <div className="lstep">
      <h2>Pick two songs to practice with</h2>
      <p className="lp">Song A plays first. You'll bring song B in. Songs with matching keys and tempos are easiest.</p>
      <div className="slots">
        <SongSlot label="Song A" track={tracks.find(t => t.id === a)} onClick={() => setPicker('a')} />
        <div className="slot-arrow">→</div>
        <SongSlot label="Song B" track={tracks.find(t => t.id === b)} onClick={() => setPicker('b')} />
      </div>
      <div className="lactions">
        <button className="btn ghost" onClick={pickForMe} disabled={busy || ready.length < 2}>{busy ? <><Spinner /> Finding a pair</> : 'Pick a good pair for me'}</button>
        <button className="btn primary lg" onClick={go} disabled={!a || !b || a === b || busy}>{busy ? <Spinner /> : 'Continue'}</button>
      </div>
      {ready.length < 2 && <p className="lp small">You need at least two songs. Add some in the picker (Audius has free full-length tracks).</p>}
      {picker && (
        <SongPicker title={picker === 'a' ? 'Choose song A' : 'Choose song B'} exclude={picker === 'a' ? (b ? [b] : []) : (a ? [a] : [])}
          after={picker === 'b' ? a : null} onClose={() => setPicker(null)}
          onPick={([id]) => { picker === 'a' ? setA(id) : setB(id); setPicker(null) }} />
      )}
    </div>
  )
}

function Watch({ lesson, tp, onNext }: { lesson: LessonT; tp: TeacherPlan; onNext: () => void }) {
  const [render, setRender] = useState<RenderResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [playing, setPlaying] = useState(false)
  useAutomation(render, playing)
  useEffect(() => () => { engine().mix.stop(); useStore.getState().setTransport({ kind: 'decks' }) }, [])
  const watch = async () => {
    const e = engine()
    if (playing) { e.mix.stop(); setPlaying(false); useStore.getState().setTransport({ kind: 'decks' }); return }
    setBusy(true)
    try {
      const r = render ?? await api.render({ a: tp.a.id, b: tp.b.id, cand_id: tp.candidate.id, technique: tp.technique.id })
      setRender(r)
      await e.resume()
      e.mix.set(await e.fetchBuffer(r.url), r.url)
      e.mix.onEnded = () => { setPlaying(false); useStore.getState().setTransport({ kind: 'decks' }) }
      useStore.getState().setTransport({ kind: 'mix', render: r, variant: 'segue' })
      e.mix.play(Math.max(0, r.lead - 8))
      setPlaying(true)
    } finally { setBusy(false) }
  }
  const mine = tp.technique.steps.filter(s => s.controls.some(c => lesson.focus.includes(c as Control | 'b_play')))
  return (
    <div className="lstep two">
      <div>
        <h2>{lesson.title}</h2>
        <p className="lp">{lesson.intro}</p>
        <div className="yourjob">
          <div className="yj-title">Your job</div>
          <ol>
            {mine.map((s, i) => <li key={i}><span className="num">{s.beat < 0 ? `${s.beat}` : s.beat === 0 ? 'ON 1' : `+${s.beat}`}</span><div><b>{s.title}</b><p>{s.detail}</p></div></li>)}
          </ol>
          <div className="yj-foot">Segue handles {tp.technique.steps.length - mine.length ? 'everything else' : 'nothing else: this one is all you'}.</div>
        </div>
        <div className="lactions">
          <button className="btn ghost" onClick={watch} disabled={busy}>{busy ? <Spinner /> : playing ? '■ Stop' : '▶ Watch Segue do it first'}</button>
          <button className="btn primary lg" onClick={() => { engine().mix.stop(); setPlaying(false); useStore.getState().setTransport({ kind: 'decks' }); onNext() }}>I'm ready</button>
        </div>
      </div>
      <div>
        <div className="lcard">
          <div className="lc-title">Every move, beat by beat</div>
          {render ? <LiveLanes render={render} live={playing} /> : <LanesDiagram t={tp.technique} />}
          <Coach path="/api/coach/transition" body={{ a: tp.a.id, b: tp.b.id, cand_id: tp.candidate.id, technique: tp.technique.id }} deps={[tp.candidate.id, tp.technique.id]} />
        </div>
      </div>
    </div>
  )
}

function Setup({ lesson, tp, assist, onNext }: { lesson: LessonT; tp: TeacherPlan; assist: Assist; onNext: () => void }) {
  const [, tick] = useState(0)
  const controls = useStore(s => s.controls)
  const setControl = useStore(s => s.setControl)
  const e = engine()
  useEffect(() => { const id = setInterval(() => tick(x => x + 1), 150); return () => clearInterval(id) }, [])
  const start = targetsAt(tp.technique, -2)
  useEffect(() => {
    const s = useStore.getState()
    s.resetMixer()
    s.setQuantize(assist !== 'test')
    s.setGhost(assist === 'test' ? null : start)
    e.decks.a.pause(); e.decks.b.pause()
    e.decks.a.setRate(1)
    e.decks.a.seek(tp.practice_start)
    e.decks.b.setRate(1)
    e.decks.b.seek(0)
    automateOthers(lesson, start)
    // Linked filters start at the left of the blend: A open, B muffled.
    if (lesson.focus.includes('a_filter') && lesson.focus.includes('b_filter')) s.setControls({ filter: 0 }, { filter: start.b_filter })
    if (assist === 'guided') { e.decks.b.seek(tp.b_in); e.decks.b.setRate(tp.tempo_ratio) }
    return () => s.setGhost(null)
  }, [tp]) // eslint-disable-line react-hooks/exhaustive-deps

  const focusCtl = CONTROLS.filter(c => lesson.focus.includes(c) && tp.technique.lanes[c] && !c.endsWith('echo'))
  const items = [
    { id: 'cue', label: 'Cue song B at its first phrase', ok: Math.abs(e.decks.b.position() - tp.b_in) < 0.06, fix: () => e.decks.b.seek(tp.b_in) },
    { id: 'sync', label: `Sync song B to song A's tempo (${(tp.tempo_ratio * 100 - 100).toFixed(1)}%)`, ok: Math.abs(e.decks.b.rate - tp.tempo_ratio) < 0.003, fix: () => e.decks.b.setRate(tp.tempo_ratio) },
    ...focusCtl.map(c => {
      const [d, k] = split(c)
      const v = start[c]
      const what = k === 'vol' ? (v < 0.05 ? 'all the way down' : 'all the way up') : k === 'low' ? (v < -0.9 ? 'turned fully left (bass off)' : 'in the middle') : v < -0.05 ? 'turned left (muffled)' : 'in the middle'
      return { id: c, label: `${CONTROL_LABEL[c].replace('A ', 'Song A ').replace('B ', 'Song B ')} ${what}`, ok: Math.abs(controls[d][k] - v) < 0.12, fix: () => setControl(d, k, v) }
    }),
  ]
  const ready = items.every(i => i.ok)
  return (
    <div className="lstep">
      <h2>Get ready</h2>
      <p className="lp">{assist === 'guided' ? 'Segue cued and synced song B for you. Set your controls to match the glowing markers.' : assist === 'coached' ? 'Cue and sync song B, then set your controls to the glowing markers.' : 'Set everything up yourself. No markers in test mode.'}</p>
      <div className="setup-grid">
        <ul className="checks">
          {items.map(i => (
            <li key={i.id} className={i.ok ? 'ok' : ''}>
              <span className="ck">{i.ok ? '✓' : ''}</span>{i.label}
              {!i.ok && <button className="link" onClick={i.fix}>do it for me</button>}
            </li>
          ))}
        </ul>
        <BigControls lesson={{ ...lesson, focus: lesson.focus.filter(f => f !== 'b_play') }} ghost={assist !== 'test'} />
      </div>
      {assist !== 'guided' && (
        <div className="deckhelp">
          <button className="btn ghost sm" onClick={() => e.decks.b.seek(tp.b_in)}>CUE song B</button>
          <button className="btn ghost sm" onClick={() => e.decks.b.setRate(tp.tempo_ratio)}>SYNC song B</button>
        </div>
      )}
      <div className="lactions">
        <button className="btn primary lg" onClick={onNext}>{ready ? 'Start' : 'Start anyway'}</button>
      </div>
    </div>
  )
}

interface Sample { a_t: number; [k: string]: number }

function Play({ lesson, tp, assist, onDone }: { lesson: LessonT; tp: TeacherPlan; assist: Assist; onDone: (r: GradeResult) => void }) {
  const e = engine()
  const period = tp.beat_period
  const T = tp.technique.beats
  const bStart = useRef<number | null>(null)
  const samples = useRef<Sample[]>([])
  const last = useRef(0)
  const finished = useRef(false)
  const [v, setV] = useState({ toGo: 99, rel: -99, started: false })
  const [grading, setGrading] = useState(false)
  const an = useStore(s => s.analyses[tp.a.id])
  const quantize = assist !== 'test'
  const showGhost = assist !== 'test'

  const dropB = useCallback(() => {
    if (bStart.current !== null || !an) return
    const posA = e.decks.a.position()
    const b = e.decks.b
    if (!quantize) { bStart.current = posA; b.play(); return }
    const k = (posA - an.grid_offset) / period
    const nearest = Math.round(k)
    const diff = k - nearest
    if (diff >= 0) { b.seek(b.position() + diff * period * b.rate); b.play() }
    else b.play(e.ctx.currentTime + (-diff * period) / e.decks.a.rate)
    bStart.current = an.grid_offset + nearest * period
  }, [an, e, period, quantize])

  const finish = useCallback(async () => {
    if (finished.current) return
    finished.current = true
    e.decks.a.pause(); e.decks.b.pause()
    useStore.getState().setGhost(null)
    setGrading(true)
    try {
      onDone(await api.grade({
        a: tp.a.id, b: tp.b.id, cand_id: tp.candidate.id, technique: tp.technique.id,
        perf: { samples: samples.current, b_start_a_time: bStart.current, b_start_offset: tp.b_in, b_rate: e.decks.b.rate, quantized: quantize, lesson: lesson.id, focus: lesson.focus },
      }))
    } catch (err) { useStore.getState().toast((err as Error).message, 'error'); setGrading(false) }
  }, [e, lesson.id, onDone, quantize, tp])

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.code === 'Space') { ev.preventDefault(); dropB() }
      if (ev.code === 'KeyE' && lesson.focus.includes('a_echo')) useStore.getState().setControl('a', 'echo', ev.type === 'keydown' ? 1 : 0)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    useStore.getState().setBPlayOverride(dropB)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); useStore.getState().setBPlayOverride(null) }
  }, [dropB, lesson.focus])

  useEffect(() => {
    e.resume().then(() => { e.decks.b.pause(); e.decks.a.seek(tp.practice_start); e.decks.a.play() })
    const loop = () => {
      if (finished.current) return
      const posA = e.decks.a.position()
      const started = bStart.current !== null
      const rel = started ? (posA - bStart.current!) / period : Math.min((posA - tp.a_out) / period, -0.01)
      const targets = targetsAt(tp.technique, rel)
      useStore.getState().setGhost(showGhost ? targets : null)
      automateOthers(lesson, targets)
      const now = performance.now()
      if (now - last.current > 33) {
        last.current = now
        const c = useStore.getState().controls
        samples.current.push({ a_t: posA, a_vol: c.a.vol, b_vol: c.b.vol, a_low: c.a.low, b_low: c.b.low, a_mid: c.a.mid, b_mid: c.b.mid,
          a_high: c.a.high, b_high: c.b.high, a_filter: c.a.filter, b_filter: c.b.filter, a_echo: c.a.echo })
      }
      const realRel = started ? rel : (posA - tp.a_out) / period
      setV({ toGo: (tp.a_out - posA) / period, rel: realRel, started })
      if ((started && rel > T + 6) || (!started && realRel > 16)) finish()
    }
    const id = setInterval(loop, 25)
    return () => { clearInterval(id); e.decks.a.pause(); e.decks.b.pause() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (grading) return <div className="lstep center"><Spinner size={22} /><h2>Grading your transition…</h2></div>

  const steps = tp.technique.steps
  const mine = (s: { controls: string[] }) => s.controls.some(c => lesson.focus.includes(c as Control | 'b_play'))
  const current = v.started ? [...steps].reverse().find(s => s.beat <= v.rel && mine(s)) : null
  const nextStep = v.started ? steps.find(s => s.beat > v.rel && mine(s)) : null
  const bars = Math.floor(Math.max(0, v.toGo) / 4)
  const beatInBar = 4 - Math.floor(Math.max(0, v.toGo) % 4)
  const now = v.toGo < 0.6 && v.toGo > -1.5

  return (
    <div className="lstep play">
      <div className={`bigcue ${now && !v.started ? 'now' : ''} ${v.started ? 'live' : ''}`}>
        {!v.started ? (
          v.toGo > 0.6 ? (
            <>
              <div className="bq-kicker">{lesson.focus.includes('a_echo') ? 'Hold ECHO on the last beat, then drop B' : 'Get ready to start song B'}</div>
              <div className="bq-big num">{bars > 0 ? bars : Math.ceil(v.toGo)}</div>
              <div className="bq-unit">{bars > 0 ? `bar${bars === 1 ? '' : 's'} to go` : 'beats…'}</div>
              <div className="bq-beats">{[1, 2, 3, 4].map(i => <span key={i} className={i <= beatInBar ? 'on' : ''} />)}</div>
            </>
          ) : v.toGo > -1.5 ? <><div className="bq-big">NOW!</div><div className="bq-unit">Press PLAY B (or Space)</div></> : <><div className="bq-big late">Late</div><div className="bq-unit">Press PLAY B anyway</div></>
        ) : current ? (
          <><div className="bq-kicker">Beat {Math.max(0, Math.round(v.rel))} of {T}</div><div className="bq-do">{current.title}</div><div className="bq-detail">{current.detail}</div>
            {nextStep && <div className="bq-next">Next in {Math.max(0, Math.ceil(nextStep.beat - v.rel))} beats: {nextStep.title}</div>}</>
        ) : <><div className="bq-kicker">Beat {Math.max(0, Math.round(v.rel))} of {T}</div><div className="bq-do">Nice. Let it ride.</div>{nextStep && <div className="bq-next">Next in {Math.max(0, Math.ceil(nextStep.beat - v.rel))} beats: {nextStep.title}</div>}</>}
      </div>
      <BigControls lesson={lesson} ghost={showGhost} onPlayB={dropB} bPlaying={v.started} />
      <div className="lactions"><button className="btn ghost sm" onClick={finish}>Finish & grade</button></div>
    </div>
  )
}

function Results({ tp, r, lesson, onRetry, onWatch }: { tp: TeacherPlan; r: GradeResult; lesson: LessonT; onRetry: () => void; onWatch: () => void }) {
  const pass = r.score >= 70
  const nextLesson = LESSONS.find(l => l.n === lesson.n + 1)
  useEffect(() => { useAuth.getState().refresh() }, [])
  return (
    <div className="lstep two">
      <div>
        <div className="result-head">
          <div className={`bigrade g-${r.grade}`}>{r.grade}</div>
          <div>
            <h2>{pass ? 'Lesson passed!' : 'Almost there.'}</h2>
            <p className="lp">{pass ? 'That transition would hold a dance floor.' : 'Score 70 to pass. Here’s what to work on.'}</p>
          </div>
          <ScoreRing value={r.score} size={84} color={pass ? 'var(--good)' : 'var(--b)'} label="score" />
        </div>
        <div className="mbars">
          {Object.entries(r.metrics).map(([k, m]) => (
            <div className="mbar" key={k}><span>{m.label}</span><span className="bar"><span style={{ width: `${m.score}%` }} className={m.score >= 80 ? 'good' : m.score >= 55 ? 'mid' : 'low'} /></span><b className="num">{Math.round(m.score)}</b></div>
          ))}
        </div>
        {r.tips.length > 0 && <ul className="tiplist">{r.tips.map((t, i) => <li key={i}>{t}</li>)}</ul>}
        <div className="lactions">
          <button className="btn primary lg" onClick={onRetry}>Try again</button>
          <button className="btn ghost" onClick={onWatch}>Watch Segue do it</button>
          {pass && nextLesson && <button className="btn ghost" onClick={() => navigate(`/learn/${nextLesson.id}`)}>Next: {nextLesson.title} →</button>}
        </div>
      </div>
      <div>
        <div className="lcard">
          <div className="lc-title">Your faders vs. the plan</div>
          <TraceChart r={r} t={tp.technique} />
          <div className="legend"><span><i className="solid" />you</span><span><i className="dash" />target</span><span><i className="clash" />basslines clashing</span></div>
          <Coach path="/api/coach/performance" body={{ a: tp.a.id, b: tp.b.id, cand_id: tp.candidate.id, technique: tp.technique.id, result: r }} deps={[r]} />
        </div>
      </div>
    </div>
  )
}

export function Lesson({ id }: { id: string }) {
  const lesson = id.startsWith('practice-') ? practiceLesson(id.slice(9)) : (LESSONS.find(l => l.id === id) ?? LESSONS[0])
  const assist = useAuth(s => s.user?.profile?.assist) ?? 'guided'
  const [step, setStep] = useState<Step>('songs')
  const [tp, setTp] = useState<TeacherPlan | null>(null)
  const [result, setResult] = useState<GradeResult | null>(null)
  const [run, setRun] = useState(0)
  useEffect(() => { setStep('songs'); setTp(null) }, [id])
  useEffect(() => () => { const e = engine(); e.decks.a.pause(); e.decks.b.pause(); e.mix.stop(); useStore.getState().setGhost(null) }, [])
  const idx = STEPS.findIndex(s => s.id === step)

  return (
    <Shell theme="studio">
      <div className="lesson-page">
        <div className="lesson-top">
          <button className="back" onClick={() => navigate(id.startsWith('practice-') ? '/practice' : '/learn')}>{id.startsWith('practice-') ? '← Practice' : '← Lessons'}</button>
          <div className="lt-title"><span>{lesson.n ? `Lesson ${lesson.n}  ` : ''}{lesson.skill}</span><b>{lesson.title}</b></div>
          <ol className="lsteps">
            {STEPS.map((s, i) => (
              <li key={s.id} className={`${i === idx ? 'on' : ''} ${i < idx ? 'done' : ''}`}
                onClick={() => { if (i < idx && step !== 'play' && (s.id === 'songs' || tp)) setStep(s.id) }}>
                <span>{i < idx ? '✓' : i + 1}</span>{s.label}
              </li>
            ))}
          </ol>
          <span className="assist-chip" title={ASSIST_INFO[assist].text}>{ASSIST_INFO[assist].label}</span>
        </div>
        {step !== 'songs' && <div className="lesson-waves"><Waveforms /></div>}
        {step === 'songs' && <Songs lesson={lesson} onReady={p => { setTp(p); setStep('watch') }} />}
        {step === 'watch' && tp && <Watch lesson={lesson} tp={tp} onNext={() => setStep('setup')} />}
        {step === 'setup' && tp && <Setup lesson={lesson} tp={tp} assist={assist} onNext={() => { setRun(r => r + 1); setStep('play') }} />}
        {step === 'play' && tp && <Play key={run} lesson={lesson} tp={tp} assist={assist} onDone={r => { setResult(r); setStep('results') }} />}
        {step === 'results' && tp && result && <Results tp={tp} r={result} lesson={lesson} onRetry={() => setStep('setup')} onWatch={() => setStep('watch')} />}
      </div>
    </Shell>
  )
}
