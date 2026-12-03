import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { engine } from '../audio/engine'
import type { ChannelControls } from '../audio/engine'
import { api } from '../lib/api'
import type { Control, GradeResult, RenderResult, TeacherPlan, Technique } from '../lib/types'
import { CONTROLS, CONTROL_LABEL, targetsAt } from '../lib/lanes'
import { COLORS } from '../lib/waveform'
import { CandidateRow, LanesDiagram, PlanHeader, WhyBars, useSelected } from './PlanParts'
import { LiveLanes, useAutomation } from './AutoDJ'
import { Coach } from './Coach'
import { ScoreRing, Spinner } from './Controls'

type Step = 'choose' | 'learn' | 'prepare' | 'perform' | 'review'
const STEPS: { id: Step; label: string }[] = [
  { id: 'choose', label: 'Pick a moment' }, { id: 'learn', label: 'Learn' }, { id: 'prepare', label: 'Set up' },
  { id: 'perform', label: 'Perform' }, { id: 'review', label: 'Review' },
]

const KEY_OF: Record<string, keyof ChannelControls> = { vol: 'vol', low: 'low', mid: 'mid', high: 'high', filter: 'filter', echo: 'echo' }
const split = (c: Control) => [c[0] as 'a' | 'b', KEY_OF[c.slice(2)]] as const

function describe(c: Control, v: number): string {
  const [, k] = split(c)
  const deck = c[0].toUpperCase()
  if (k === 'vol') return v < 0.05 ? `${deck} fader all the way down` : v > 0.95 ? `${deck} fader all the way up` : `${deck} fader at ${Math.round(v * 100)}%`
  if (k === 'filter') return Math.abs(v) < 0.05 ? `${deck} filter centred` : v < 0 ? `${deck} filter turned left (muffled)` : `${deck} filter turned right (thin)`
  if (k === 'echo') return v > 0.5 ? `${deck} echo on` : `${deck} echo off`
  const band = k === 'low' ? 'bass' : k === 'mid' ? 'mids' : 'highs'
  return v <= -0.95 ? `${deck} ${band} killed (knob all the way left)` : Math.abs(v) < 0.08 ? `${deck} ${band} at 12 o'clock` : `${deck} ${band} at ${v > 0 ? '+' : ''}${(v * (v > 0 ? 6 : 30)).toFixed(0)} dB`
}

function Stepper({ step, onJump }: { step: Step; onJump: (s: Step) => void }) {
  const idx = STEPS.findIndex(s => s.id === step)
  return (
    <div className="stepper">
      {STEPS.map((s, i) => (
        <button key={s.id} className={`${i === idx ? 'on' : ''} ${i < idx ? 'done' : ''}`} disabled={i > idx || step === 'perform'} onClick={() => onJump(s.id)}>
          <span className="dot">{i < idx ? '✓' : i + 1}</span>{s.label}
        </button>
      ))}
    </div>
  )
}

// ------------------------------------------------------------------ learn

function Learn({ tp, onNext }: { tp: TeacherPlan; onNext: () => void }) {
  const { plan } = useSelected()
  const [render, setRender] = useState<RenderResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [playing, setPlaying] = useState(false)
  const setTransport = useStore(s => s.setTransport)
  useAutomation(render, playing)
  useEffect(() => () => { engine().mix.stop(); useStore.getState().setTransport({ kind: 'decks' }) }, [])

  const watch = async () => {
    if (playing) { engine().mix.stop(); setPlaying(false); setTransport({ kind: 'decks' }); return }
    setBusy(true)
    try {
      const r = render ?? await api.render({ a: tp.a.id, b: tp.b.id, cand_id: tp.candidate.id, technique: tp.technique.id })
      setRender(r)
      const e = engine()
      await e.resume()
      const buf = await e.fetchBuffer(r.url)
      e.mix.set(buf, r.url)
      e.mix.onEnded = () => { setPlaying(false); setTransport({ kind: 'decks' }) }
      setTransport({ kind: 'mix', render: r, variant: 'segue' })
      e.mix.play(Math.max(0, r.lead - 8))
      setPlaying(true)
    } finally { setBusy(false) }
  }

  return (
    <div className="lesson">
      <div className="technique-card">
        <div className="tc-head"><span className="tc-name">{tp.technique.name}</span><span className="tc-tag">{tp.technique.tagline}</span></div>
        <p>{tp.technique.reason}</p>
      </div>
      <Coach path="/api/coach/transition" body={{ a: tp.a.id, b: tp.b.id, cand_id: tp.candidate.id, technique: tp.technique.id }} deps={[tp.candidate.id, tp.technique.id]} />
      <div className="section-title">The moves, beat by beat</div>
      <ol className="moves">
        {tp.technique.steps.map((s, i) => (
          <li key={i}><span className="beat-chip mono">{s.beat < 0 ? `${s.beat}` : s.beat === 0 ? 'ON 1' : `+${s.beat}`}</span><div><b>{s.title}</b><p>{s.detail}</p></div></li>
        ))}
      </ol>
      {render ? <LiveLanes render={render} live={playing} /> : <LanesDiagram t={tp.technique} />}
      {plan && <details className="why-details"><summary>Why Segue picked this moment</summary><WhyBars c={tp.candidate} plan={plan} /></details>}
      <div className="play-row">
        <button className="btn-ghost" onClick={watch} disabled={busy}>{busy ? <Spinner /> : playing ? '■ Stop' : '▶ Watch Segue do it'}</button>
        <button className="btn-primary big" onClick={() => { engine().mix.stop(); setPlaying(false); setTransport({ kind: 'decks' }); onNext() }}>I'm ready to try →</button>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ prepare

function Prepare({ tp, onNext }: { tp: TeacherPlan; onNext: () => void }) {
  const [, tick] = useState(0)
  const controls = useStore(s => s.controls)
  const setControl = useStore(s => s.setControl)
  const setGhost = useStore(s => s.setGhost)
  const quantize = useStore(s => s.quantize)
  const setQuantize = useStore(s => s.setQuantize)
  const e = engine()
  useEffect(() => { const id = setInterval(() => tick(x => x + 1), 150); return () => clearInterval(id) }, [])

  const start = targetsAt(tp.technique, -2)
  useEffect(() => {
    setGhost(start)
    // Park A a few bars before the practice point so the waveform shows what's coming.
    e.decks.a.pause(); e.decks.b.pause()
    e.decks.a.setRate(1)
    e.decks.a.seek(tp.practice_start)
    return () => setGhost(null)
  }, [tp]) // eslint-disable-line react-hooks/exhaustive-deps

  const relevant = CONTROLS.filter(c => tp.technique.lanes[c] && !c.endsWith('echo'))
  const items = [
    { id: 'cue', label: `Cue B at its phrase start (${tp.b_in.toFixed(1)}s): press CUE on deck B`, ok: Math.abs(e.decks.b.position() - tp.b_in) < 0.06,
      fix: () => e.decks.b.seek(tp.b_in) },
    { id: 'sync', label: `Sync B to A's tempo (${(tp.tempo_ratio * 100 - 100).toFixed(1)}%): press SYNC on deck B`, ok: Math.abs(e.decks.b.rate - tp.tempo_ratio) < 0.003,
      fix: () => e.decks.b.setRate(tp.tempo_ratio) },
    ...relevant.map(c => {
      const [d, k] = split(c)
      const target = start[c]
      return { id: c, label: describe(c, target), ok: Math.abs(controls[d][k] - target) < 0.12, fix: () => setControl(d, k, target) }
    }),
  ]
  const ready = items.every(i => i.ok)

  return (
    <div className="lesson">
      <p className="lead-text">Get the mixer into its starting position. The <span className="ghost-inline" /> markers on the knobs and faders show where each control should be.</p>
      <ul className="checklist">
        {items.map(i => (
          <li key={i.id} className={i.ok ? 'ok' : ''}>
            <span className="check">{i.ok ? '✓' : ''}</span>
            <span>{i.label}</span>
            {!i.ok && <button className="btn-ghost tiny" onClick={i.fix}>Do it for me</button>}
          </li>
        ))}
      </ul>
      <label className="toggle">
        <input type="checkbox" checked={quantize} onChange={e => setQuantize(e.target.checked)} />
        <span><b>Quantize</b> snaps B's start to the nearest beat of A. Turn it off for a real challenge.</span>
      </label>
      <div className="play-row">
        <button className="btn-primary big" onClick={onNext}>{ready ? 'Start the practice run →' : 'Start anyway →'}</button>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ perform

interface Sample { a_t: number; [k: string]: number }

function Perform({ tp, onDone }: { tp: TeacherPlan; onDone: (r: GradeResult) => void }) {
  const e = engine()
  const period = tp.beat_period
  const T = tp.technique.beats
  const bStart = useRef<number | null>(null)
  const samples = useRef<Sample[]>([])
  const lastSample = useRef(0)
  const finished = useRef(false)
  const [view, setView] = useState({ beatsToGo: 0, beatRel: -999, started: false })
  const [grading, setGrading] = useState(false)
  const quantize = useStore(s => s.quantize)
  const setGhost = useStore(s => s.setGhost)
  const setBPlayOverride = useStore(s => s.setBPlayOverride)
  const an = useStore(s => s.analyses[tp.a.id])

  const dropB = useCallback(() => {
    if (bStart.current !== null || !an) return
    const posA = e.decks.a.position()
    const b = e.decks.b
    if (Math.abs(b.position() - tp.b_in) > 2) b.seek(tp.b_in)
    if (!quantize) {
      bStart.current = posA
      b.play()
      return
    }
    const k = (posA - an.grid_offset) / period
    const nearest = Math.round(k)
    const diff = k - nearest
    const beatTime = an.grid_offset + nearest * period
    if (diff >= 0) {                     // just after a beat: start now, skipping ahead the same amount
      b.seek(b.position() + diff * period * b.rate)
      b.play()
    } else {                             // just before a beat: start exactly on it
      b.play(e.ctx.currentTime + (-diff * period) / e.decks.a.rate)
    }
    bStart.current = beatTime
  }, [an, e, period, quantize, tp.b_in])

  const finish = useCallback(async () => {
    if (finished.current) return
    finished.current = true
    e.decks.a.pause(); e.decks.b.pause()
    setGhost(null)
    setGrading(true)
    try {
      const r = await api.grade({
        a: tp.a.id, b: tp.b.id, cand_id: tp.candidate.id, technique: tp.technique.id,
        perf: { samples: samples.current, b_start_a_time: bStart.current, b_start_offset: tp.b_in, b_rate: e.decks.b.rate, quantized: quantize },
      })
      onDone(r)
    } catch (err) {
      useStore.getState().toast((err as Error).message, 'error')
      setGrading(false)
    }
  }, [e, onDone, quantize, setGhost, tp])

  useEffect(() => {
    setBPlayOverride(dropB)
    const onKey = (ev: KeyboardEvent) => { if (ev.code === 'Space') { ev.preventDefault(); dropB() } }
    window.addEventListener('keydown', onKey)
    return () => { setBPlayOverride(null); window.removeEventListener('keydown', onKey) }
  }, [dropB, setBPlayOverride])

  useEffect(() => {
    e.resume().then(() => {
      e.decks.b.pause()
      e.decks.a.seek(tp.practice_start)
      e.decks.a.play()
    })
    // setInterval, not requestAnimationFrame: it keeps grading even if the window loses focus.
    const loop = () => {
      if (finished.current) return
      const posA = e.decks.a.position()
      const started = bStart.current !== null
      const beatRel = started ? (posA - bStart.current!) / period : (posA - tp.a_out) / period
      setGhost(targetsAt(tp.technique, started ? beatRel : Math.min(beatRel, -0.01)))
      const now = performance.now()
      if (now - lastSample.current > 33) {
        lastSample.current = now
        const c = useStore.getState().controls
        samples.current.push({
          a_t: posA, a_vol: c.a.vol, b_vol: c.b.vol, a_low: c.a.low, b_low: c.b.low, a_mid: c.a.mid, b_mid: c.b.mid,
          a_high: c.a.high, b_high: c.b.high, a_filter: c.a.filter, b_filter: c.b.filter, a_echo: c.a.echo,
        })
      }
      setView({ beatsToGo: (tp.a_out - posA) / period, beatRel, started })
      if ((started && beatRel > T + 6) || (!started && beatRel > 24) || !e.decks.a.playing && posA > tp.practice_start + 1) {
        finish()
      }
    }
    const id = setInterval(loop, 25)
    return () => { clearInterval(id); e.decks.a.pause(); e.decks.b.pause() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (grading) return <div className="panel-empty"><Spinner /> Grading your transition…</div>

  const { beatsToGo, beatRel, started } = view
  const steps = tp.technique.steps
  const current = started ? [...steps].reverse().find(s => s.beat <= beatRel) : steps[0]
  const next = started ? steps.find(s => s.beat > beatRel) : steps.find(s => s.beat >= 0)
  const bars = Math.floor(Math.max(0, beatsToGo) / 4)
  const beatInBar = 4 - Math.floor(Math.max(0, beatsToGo) % 4)
  const inWindow = beatsToGo < 0.6 && beatsToGo > -1.2

  return (
    <div className="lesson perform">
      {!started ? (
        <div className={`countdown ${inWindow ? 'now' : ''} ${beatsToGo < -1.2 ? 'late' : ''}`}>
          {beatsToGo > 0.6 ? (
            <>
              <div className="cd-big mono">{bars > 0 ? bars : Math.ceil(beatsToGo)}</div>
              <div className="cd-unit">{bars > 0 ? `bar${bars === 1 ? '' : 's'} to the drop-in` : `beat${Math.ceil(beatsToGo) === 1 ? '' : 's'}…`}</div>
              <div className="beat-dots">{[1, 2, 3, 4].map(i => <span key={i} className={i <= beatInBar ? 'on' : ''} />)}</div>
            </>
          ) : beatsToGo > -1.2 ? <div className="cd-big">NOW</div> : <div className="cd-big late">Late!</div>}
          <button className="drop-btn" onClick={dropB}>DROP B <kbd>space</kbd></button>
        </div>
      ) : (
        <div className="live-step">
          <div className="ls-beat mono">beat {Math.max(0, beatRel).toFixed(1)} / {T}</div>
          {current && <div className="ls-current"><b>{current.title}</b><p>{current.detail}</p></div>}
          {next && <div className="ls-next">Next in {Math.max(0, next.beat - beatRel).toFixed(0)} beats: <b>{next.title}</b>, {next.controls.map(c => CONTROL_LABEL[c] ?? c).join(', ')}</div>}
        </div>
      )}
      <LanesDiagram t={tp.technique} beat={beatRel} />
      <div className="play-row">
        <button className="btn-ghost" onClick={finish}>Finish & grade</button>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ review

export function TraceChart({ r, t }: { r: GradeResult; t: Technique }) {
  if (!r.trace || !r.trace.beats.length) return null
  const { beats } = r.trace
  const W = 360, H = 120
  const b0 = Math.min(-4, beats[0]), b1 = Math.max(t.beats + 4, beats[beats.length - 1])
  const x = (b: number) => ((b - b0) / (b1 - b0)) * W
  const y = (v: number) => H - 8 - v * (H - 16)
  const line = (vals: number[]) => vals.map((v, i) => `${x(beats[i]).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  return (
    <svg className="trace" viewBox={`0 0 ${W} ${H}`} width="100%">
      <rect x={x(0)} y={0} width={x(t.beats) - x(0)} height={H} className="trace-window" />
      {r.trace.clash.map((v, i) => v > 0.15 ? <rect key={i} x={x(beats[i])} y={y(Math.min(1, v))} width={Math.max(1, x(beats[Math.min(i + 1, beats.length - 1)]) - x(beats[i]))} height={H - 8 - y(Math.min(1, v))} className="trace-clash" /> : null)}
      <polyline points={line(r.trace.a_vol_target)} className="trace-target" stroke={COLORS.a} />
      <polyline points={line(r.trace.b_vol_target)} className="trace-target" stroke={COLORS.b} />
      <polyline points={line(r.trace.a_vol)} className="trace-user" stroke={COLORS.a} />
      <polyline points={line(r.trace.b_vol)} className="trace-user" stroke={COLORS.b} />
      <text x={x(0) + 3} y={11} className="lane-tick">B in</text>
    </svg>
  )
}

function Review({ tp, r, onRetry, onLearn, onChoose }: { tp: TeacherPlan; r: GradeResult; onRetry: () => void; onLearn: () => void; onChoose: () => void }) {
  const color = r.score >= 82 ? '#a3e635' : r.score >= 65 ? '#fbbf24' : '#ff6b6b'
  return (
    <div className="lesson review">
      <div className="grade-row">
        <div className={`grade grade-${r.grade}`}>{r.grade}</div>
        <ScoreRing value={r.score} size={78} color={color} label="score" />
        <div className="grade-notes">
          {r.details && <div className="mono small">B came in {Math.abs(r.details.timing_error_ms).toFixed(0)} ms {r.details.timing_error_ms >= 0 ? 'late' : 'early'}, drift {r.details.tempo_drift_ms.toFixed(0)} ms</div>}
          {r.history && r.history.length > 1 && (
            <div className="history">{r.history.slice(-8).map((h, i) => <span key={i} style={{ height: `${Math.max(8, h.score)}%` }} title={`${h.grade}, ${h.score}`} />)}</div>
          )}
        </div>
      </div>
      <div className="metrics">
        {Object.entries(r.metrics).map(([k, m]) => (
          <div className="metric" key={k}>
            <span>{m.label}</span>
            <span className="bar"><span style={{ width: `${m.score}%`, background: m.score >= 80 ? '#a3e635' : m.score >= 55 ? '#fbbf24' : '#ff6b6b' }} /></span>
            <b className="mono">{Math.round(m.score)}</b>
          </div>
        ))}
      </div>
      <div className="section-title">Your faders vs. the plan <span className="muted">solid = you, dashed = target, red = basslines clashing</span></div>
      <TraceChart r={r} t={tp.technique} />
      <Coach path="/api/coach/performance" body={{ a: tp.a.id, b: tp.b.id, cand_id: tp.candidate.id, technique: tp.technique.id, result: r }} deps={[r]} />
      {r.tips.length > 0 && <ul className="tips">{r.tips.map((t, i) => <li key={i}>{t}</li>)}</ul>}
      <div className="play-row">
        <button className="btn-primary big" onClick={onRetry}>Try again</button>
        <button className="btn-ghost" onClick={onLearn}>Watch Segue do it</button>
        <button className="btn-ghost" onClick={onChoose}>Another moment</button>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ main

export function Teacher() {
  const { plan, cand } = useSelected()
  const planLoading = useStore(s => s.planLoading)
  const deck = useStore(s => s.deck)
  const selectCand = useStore(s => s.selectCand)
  const technique = useStore(s => s.technique)
  const resetMixer = useStore(s => s.resetMixer)
  const [step, setStep] = useState<Step>('choose')
  const [tp, setTp] = useState<TeacherPlan | null>(null)
  const [result, setResult] = useState<GradeResult | null>(null)
  const [run, setRun] = useState(0)

  useEffect(() => { setStep('choose'); setTp(null) }, [plan])

  const begin = async () => {
    if (!plan || !cand) return
    const p = await api.teacherPlan({ a: plan.a.id, b: plan.b.id, cand_id: cand.id, technique })
    setTp(p)
    setStep('learn')
  }

  const toPrepare = () => {
    resetMixer()
    const e = engine()
    e.decks.b.pause()
    e.decks.b.setRate(1)
    e.decks.b.seek(0)
    setStep('prepare')
  }

  if (!deck.a || !deck.b) {
    return (
      <div className="panel-empty">
        <h3>Teacher</h3>
        <p>Load two tracks to start a lesson. Segue picks the best moment to mix, shows you the technique beat by beat, then lets you perform it live on the decks and grades you like a DJ instructor would.</p>
      </div>
    )
  }
  if (planLoading || !plan) return <div className="panel-empty"><Spinner /> Studying both tracks…</div>

  return (
    <div className="teacher">
      <Stepper step={step} onJump={s => { if (s === 'choose') setStep('choose'); else if (s === 'learn' && tp) setStep('learn'); else if (s === 'prepare' && tp) toPrepare() }} />
      {step === 'choose' && (
        <div className="lesson">
          <PlanHeader plan={plan} />
          <div className="section-title">Pick the moment to practice</div>
          <div className="cands">
            {plan.candidates.slice(0, 4).map(c => <CandidateRow key={c.id} c={c} selected={c.id === cand?.id} onSelect={() => selectCand(c.id)} />)}
          </div>
          <div className="play-row"><button className="btn-primary big" onClick={begin} disabled={!cand}>Start lesson →</button></div>
        </div>
      )}
      {step === 'learn' && tp && <Learn tp={tp} onNext={toPrepare} />}
      {step === 'prepare' && tp && <Prepare tp={tp} onNext={() => { setRun(r => r + 1); setStep('perform') }} />}
      {step === 'perform' && tp && <Perform key={run} tp={tp} onDone={r => { setResult(r); setStep('review') }} />}
      {step === 'review' && tp && result && <Review tp={tp} r={result} onRetry={toPrepare} onLearn={() => setStep('learn')} onChoose={() => setStep('choose')} />}
    </div>
  )
}

