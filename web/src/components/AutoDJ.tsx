import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { engine } from '../audio/engine'
import { api } from '../lib/api'
import type { BaselineResult, RenderResult } from '../lib/types'
import { fmtTime } from '../lib/waveform'
import { CONTROLS } from '../lib/lanes'
import { CandidateRow, LanesDiagram, PlanHeader, WhyBars, useSelected } from './PlanParts'
import { Coach } from './Coach'
import { Spinner, Stars } from './Controls'

type Variant = 'segue' | 'baseline'

/** Drive the mixer UI from the render's automation while the mix plays. */
export function useAutomation(render: RenderResult | null, active: boolean) {
  useEffect(() => {
    if (!render || !active) return
    const st = useStore.getState()
    st.setLocked(true)
    let id = 0
    const tick = () => {
      const t = engine().mix.position()
      const i = Math.min(Math.floor(t * render.fps), (render.automation.a_vol?.length ?? 1) - 1)
      const v = (c: (typeof CONTROLS)[number]) => render.automation[c]?.[i] ?? 0
      useStore.getState().setControls(
        { vol: v('a_vol'), low: v('a_low'), mid: v('a_mid'), high: v('a_high'), filter: v('a_filter'), echo: v('a_echo') },
        { vol: v('b_vol'), low: v('b_low'), mid: v('b_mid'), high: v('b_high'), filter: v('b_filter'), echo: 0 },
      )
      id = requestAnimationFrame(tick)
    }
    // The rendered audio already contains the mix; silence the live decks while it plays.
    engine().decks.a.pause(); engine().decks.b.pause()
    id = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(id)
      useStore.getState().setLocked(false)
      useStore.getState().resetMixer()
    }
  }, [render, active])
}

function Progress({ dur, lead, trans, onSeek }: { dur: number; lead: number; trans: number; onSeek: (t: number) => void }) {
  const [, tick] = useState(0)
  useEffect(() => { const id = setInterval(() => tick(x => x + 1), 60); return () => clearInterval(id) }, [])
  const t = engine().mix.position()
  return (
    <div className="mixprog" onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onSeek(((e.clientX - r.left) / r.width) * dur) }}>
      <div className="seg seg-lead" style={{ width: `${(lead / dur) * 100}%` }}><span>A</span></div>
      <div className="seg seg-trans" style={{ width: `${(trans / dur) * 100}%` }}><span>transition</span></div>
      <div className="seg seg-tail" style={{ width: `${((dur - lead - trans) / dur) * 100}%` }}><span>B</span></div>
      <div className="mixprog-head" style={{ left: `${(t / dur) * 100}%` }} />
      <div className="mixprog-time mono">{fmtTime(t)} / {fmtTime(dur)}</div>
    </div>
  )
}

export function BlindTest({ a, b, cand, technique, onClose }: { a: string; b: string; cand: string; technique: string | null; onClose: () => void }) {
  const [trial, setTrial] = useState<{ id: number; clips: [string, string] } | null>(null)
  const [playing, setPlaying] = useState<number | null>(null)
  const [result, setResult] = useState<{ picked_segue: boolean; segue_slot: number; win_rate: number | null; trials: number } | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  useEffect(() => {
    api.blind({ a, b, cand_id: cand, technique }).then(setTrial)
    return () => audio.current?.pause()
  }, [a, b, cand, technique])
  const play = (i: number) => {
    audio.current?.pause()
    if (playing === i || !trial) { setPlaying(null); return }
    audio.current = new Audio(trial.clips[i])
    audio.current.play()
    audio.current.onended = () => setPlaying(null)
    setPlaying(i)
  }
  const choose = async (c: 1 | 2) => {
    if (!trial) return
    audio.current?.pause(); setPlaying(null)
    const r = await api.blindAnswer(trial.id, c)
    setResult({ picked_segue: r.picked_segue, segue_slot: r.segue_slot, win_rate: r.stats.blind.win_rate, trials: r.stats.blind.trials })
  }
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <h3>Blind listening test</h3>
        <p className="muted">One clip is Segue's transition, the other is a plain 10-second crossfade. Listen to both, then pick the one that sounds smoother.</p>
        {!trial ? <div className="empty"><Spinner /> Rendering both clips…</div> : (
          <div className="blind-clips">
            {[0, 1].map(i => (
              <div key={i} className={`blind-clip ${result ? (result.segue_slot === i + 1 ? 'is-segue' : 'is-base') : ''}`}>
                <button className={`btn-round play ${playing === i ? 'on' : ''}`} onClick={() => play(i)}>{playing === i ? '❚❚' : '▶'}</button>
                <b>Clip {i + 1}</b>
                {result ? <span>{result.segue_slot === i + 1 ? 'Segue' : 'Crossfade'}</span>
                  : <button className="btn-primary tiny" onClick={() => choose((i + 1) as 1 | 2)}>This one</button>}
              </div>
            ))}
          </div>
        )}
        {result && (
          <div className={`blind-result ${result.picked_segue ? 'good' : ''}`}>
            {result.picked_segue ? 'You picked Segue.' : 'You picked the crossfade.'} Segue's win rate so far: <b>{result.win_rate}%</b> over {result.trials} trial{result.trials === 1 ? '' : 's'}.
          </div>
        )}
        <div className="modal-actions"><button className="btn-ghost" onClick={onClose}>Close</button></div>
      </div>
    </div>
  )
}

export function LiveLanes({ render, live }: { render: RenderResult; live: boolean }) {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!live) return
    const id = setInterval(() => tick(x => x + 1), 50)
    return () => clearInterval(id)
  }, [live])
  const beat = live ? (engine().mix.position() - render.lead) / render.beat_period : null
  return <LanesDiagram t={render.technique} beat={beat} />
}

export function AutoDJ() {
  const { plan, cand } = useSelected()
  const planLoading = useStore(s => s.planLoading)
  const deck = useStore(s => s.deck)
  const tracks = useStore(s => s.tracks)
  const selectCand = useStore(s => s.selectCand)
  const technique = useStore(s => s.technique)
  const setTechnique = useStore(s => s.setTechnique)
  const setTransport = useStore(s => s.setTransport)
  const transport = useStore(s => s.transport)
  const toast = useStore(s => s.toast)
  const loadDeck = useStore(s => s.loadDeck)
  const [render, setRender] = useState<RenderResult | null>(null)
  const [busy, setBusy] = useState<Variant | null>(null)
  const [playing, setPlaying] = useState<Variant | null>(null)
  const [stars, setStars] = useState(0)
  const [blind, setBlind] = useState(false)
  const [suggesting, setSuggesting] = useState(false)

  useAutomation(render, playing === 'segue')
  useEffect(() => { setRender(null); setStars(0); stop() }, [cand?.id, technique]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { engine().mix.stop(); useStore.getState().setTransport({ kind: 'decks' }) }, [])

  const stop = () => {
    engine().mix.stop()
    setPlaying(null)
    if (useStore.getState().transport.kind === 'mix') setTransport({ kind: 'decks' })
  }

  const playVariant = async (v: Variant) => {
    if (!plan || !cand) return
    if (playing === v) { stop(); return }
    setBusy(v)
    try {
      const e = engine()
      await e.resume()
      let r: RenderResult | BaselineResult
      if (v === 'segue') {
        r = render ?? await api.render({ a: plan.a.id, b: plan.b.id, cand_id: cand.id, technique })
        setRender(r as RenderResult)
      } else {
        r = await api.baseline(plan.a.id, plan.b.id)
      }
      const buf = await e.fetchBuffer(r.url)
      e.decks.a.pause(); e.decks.b.pause()
      e.mix.set(buf, r.url)
      e.mix.onEnded = () => setPlaying(null)
      setTransport({ kind: 'mix', render: (v === 'segue' ? r : { ...(render ?? r), ...r }) as RenderResult, variant: v })
      e.mix.play(v === 'segue' ? Math.max(0, (r as RenderResult).lead - 8) : Math.max(0, r.lead - 6))
      setPlaying(v)
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally {
      setBusy(null)
    }
  }

  const rate = async (n: number) => {
    if (!plan || !cand) return
    setStars(n)
    try {
      const m = await api.rate({ a: plan.a.id, b: plan.b.id, cand_id: cand.id, technique: technique ?? cand.technique?.id, stars: n })
      toast(`Thanks. The ranker now learns from ${m.n_ratings} rating${m.n_ratings === 1 ? '' : 's'}.`, 'success')
    } catch (e) { toast((e as Error).message, 'error') }
  }

  const suggest = async () => {
    if (!deck.a) return
    setSuggesting(true)
    try {
      const pool = tracks.filter(t => t.status === 'ready' && t.id !== deck.a).map(t => t.id).slice(0, 30)
      const best = await api.suggest(deck.a, pool)
      if (best[0]) {
        toast(`Best next track: ${tracks.find(t => t.id === best[0].id)?.title} (${best[0].score.toFixed(0)})`, 'success')
        await loadDeck('b', best[0].id)
      }
    } catch (e) { toast((e as Error).message, 'error') } finally { setSuggesting(false) }
  }

  if (!deck.a || !deck.b) {
    return (
      <div className="panel-empty">
        <h3>Auto DJ</h3>
        <p>Load a track into deck A and another into deck B. Segue analyses every phrase of both, scores every possible switch point, then performs the best one with a real DJ technique.</p>
        {deck.a && <button className="btn-primary" onClick={suggest} disabled={suggesting}>{suggesting ? <Spinner /> : 'Find the best next track for A'}</button>}
      </div>
    )
  }
  if (planLoading || !plan) return <div className="panel-empty"><Spinner /> Scoring every phrase pair…</div>

  const tech = render?.technique
  const isMix = transport.kind === 'mix'
  return (
    <div className="autodj">
      <PlanHeader plan={plan} />
      <div className="section-title">Best moments <span className="muted">{plan.n_considered} phrase pairs scored</span></div>
      <div className="cands">
        {plan.candidates.slice(0, 5).map(c => <CandidateRow key={c.id} c={c} selected={c.id === cand?.id} onSelect={() => selectCand(c.id)} />)}
      </div>
      {cand && (
        <>
          <div className="technique-pick">
            {plan.techniques.map(t => (
              <button key={t.id} className={(technique ?? cand.technique?.id) === t.id ? 'on' : ''} onClick={() => setTechnique(t.id === cand.technique?.id ? null : t.id)} title={t.tagline}>
                {t.name}{t.id === cand.technique?.id && <i>AI pick</i>}
              </button>
            ))}
          </div>
          <div className="play-row">
            <button className={`btn-primary big ${playing === 'segue' ? 'on' : ''}`} onClick={() => playVariant('segue')} disabled={!!busy}>
              {busy === 'segue' ? <Spinner /> : playing === 'segue' ? '■ Stop' : '▶ Play Segue mix'}
            </button>
            <button className={`btn-ghost ${playing === 'baseline' ? 'on' : ''}`} onClick={() => playVariant('baseline')} disabled={!!busy}>
              {busy === 'baseline' ? <Spinner /> : playing === 'baseline' ? '■ Stop' : 'Plain crossfade'}
            </button>
            <button className="btn-ghost" onClick={() => setBlind(true)}>Blind test</button>
          </div>
          {isMix && transport.kind === 'mix' && (
            <Progress dur={engine().mix.duration} lead={transport.variant === 'segue' ? transport.render.lead : (transport.render as unknown as BaselineResult).lead}
              trans={transport.variant === 'segue' ? transport.render.transition : (transport.render as unknown as BaselineResult).transition}
              onSeek={t => engine().mix.seek(t)} />
          )}
          {render && (
            <div className="rate-row">
              <span>How did that transition sound?</span>
              <Stars value={stars} onChange={rate} />
            </div>
          )}
          <Coach path="/api/coach/transition" body={{ a: plan.a.id, b: plan.b.id, cand_id: cand.id, technique }} deps={[cand.id, technique]} />
          <div className="two-col">
            <div>
              <div className="section-title">Why this moment</div>
              <WhyBars c={cand} plan={plan} />
            </div>
            <div>
              <div className="section-title">{tech?.name ?? cand.technique?.name} automation</div>
              {tech && render ? <LiveLanes render={render} live={playing === 'segue'} />
                : <div className="muted small">Play the mix to see every fader and EQ move Segue makes.</div>}
            </div>
          </div>
        </>
      )}
      {blind && cand && <BlindTest a={plan.a.id} b={plan.b.id} cand={cand.id} technique={technique} onClose={() => setBlind(false)} />}
    </div>
  )
}
