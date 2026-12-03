/**
 * Live Auto DJ: plays a queue track after track and performs every transition
 * itself on the two Web Audio decks, exactly like a DJ would:
 *   1. while a track plays, ask the engine for the best (exit, entry) moment into the next one
 *   2. load the next track on the free deck, cue it, sync its tempo, set its EQ/filter
 *   3. start it sample-accurately on the phrase, then ride the faders/EQ/filter/echo
 *      along the technique's automation lanes
 *   4. hand over: the new track becomes the master and glides back to its own tempo
 */
import { create } from 'zustand'
import { api } from './api'
import { engine, defaultControls } from '../audio/engine'
import type { DeckId } from '../audio/engine'
import { useStore } from '../store'
import type { Analysis, Candidate, Plan, Technique } from './types'
import { targetsAt } from './lanes'

export type MixStyle = 'auto' | 'long' | 'quick'

interface Next {
  plan: Plan
  cand: Candidate
  tech: Technique
  period: number     // current track's beat length (s)
  ratio: number      // playback rate for the incoming track
  scheduled: boolean
}

interface AutoState {
  queue: string[]
  idx: number
  cur: DeckId
  phase: 'idle' | 'loading' | 'playing' | 'mixing' | 'paused' | 'ended'
  style: MixStyle
  next: Next | null
  status: string
  history: { from: string; to: string; technique: string; score: number }[]
  setQueue: (q: string[]) => void
  setStyle: (s: MixStyle) => void
}

export const useAuto = create<AutoState>(set => ({
  queue: [],
  idx: 0,
  cur: 'a',
  phase: 'idle',
  style: 'auto',
  next: null,
  status: 'Add a few songs to the queue and press play.',
  history: [],
  setQueue: (queue) => set({ queue }),
  setStyle: (style) => set({ style }),
}))

const other = (d: DeckId): DeckId => (d === 'a' ? 'b' : 'a')
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const techCache = new Map<string, Promise<Technique>>()
const getTech = (id: string, bars: number) => {
  const k = `${id}:${bars}`
  if (!techCache.has(k)) techCache.set(k, api.technique(id, bars))
  return techCache.get(k)!
}

let timer: ReturnType<typeof setInterval> | null = null
let preparing = false
let ramp: { start: number; from: number; deck: DeckId; beats: number; period: number } | null = null

/** Per-deck loudness trim, like a DJ's gain knob: every track sits at the same level. */
const trims: Record<DeckId, number> = { a: 1, b: 1 }
const TARGET_DB = -13

async function loadInto(d: DeckId, id: string): Promise<Analysis> {
  const s = useStore.getState()
  const e = engine()
  const [buf, an] = await Promise.all([e.fetchBuffer(api.audioUrl(id)), s.getAnalysis(id)])
  e.decks[d].load(buf, id)
  trims[d] = Math.min(2.2, Math.max(0.35, Math.pow(10, (TARGET_DB - an.loudness_db) / 20)))
  useStore.setState(st => ({ deck: { ...st.deck, [d]: id } }))
  return an
}

function setDeckControls(d: DeckId, c: Partial<ReturnType<typeof defaultControls>>) {
  const s = useStore.getState()
  const withTrim = { ...c, trim: trims[d] }
  s.setControls(d === 'a' ? withTrim : {}, d === 'b' ? withTrim : {})
}

const BLENDS = new Set(['bass_swap', 'filter_sweep'])

function pickTechnique(c: Candidate, style: MixStyle): string {
  const t = c.technique?.id ?? 'bass_swap'
  if (style === 'long') return t === 'bass_swap' || t === 'filter_sweep' ? t : 'bass_swap'
  if (style === 'quick') return t === 'echo_out' || t === 'drop_cut' ? t : 'echo_out'
  return t
}

/** Find the next transition from the playing track into the next one in the queue. */
async function prepareNext() {
  const st = useAuto.getState()
  if (preparing || st.next || st.idx + 1 >= st.queue.length) return
  preparing = true
  try {
    const curId = st.queue[st.idx], nextId = st.queue[st.idx + 1]
    useAuto.setState({ status: 'Listening for the best moment to mix…' })
    const plan = await api.plan(curId, nextId)
    const e = engine()
    const posA = e.decks[st.cur].position()
    const anA = await useStore.getState().getAnalysis(curId)
    const lead = 8 * anA.beat_period + 2
    let cand = plan.candidates.find(c => c.a_out > posA + lead)
    if (!cand) {
      // Too late for any planned moment: echo out on the next 4-bar line.
      const bar = anA.bars.find((b, i) => b > posA + 3 && (i - 0) % 4 === 0) ?? anA.bars.find(b => b > posA + 2)
      const base = plan.candidates[0]
      if (!bar || !base) return
      cand = { ...base, id: `now-${bar}`, a_out: bar, technique: { id: 'echo_out', name: 'Echo out', reason: 'Quick exit' } }
    }
    let techId = pickTechnique(cand, useAuto.getState().style)
    // Only blend when the tracks truly fit: a long overlap of clashing keys or tempos
    // stretched more than 6% sounds worse than a clean echo out.
    const stretch = Math.abs(cand.tempo_ratio - 1) * 100
    if (BLENDS.has(techId) && (stretch > 6 || plan.compatibility.key_score < 0.5)) techId = 'echo_out'
    const blend = BLENDS.has(techId)
    const tech = await getTech(techId, blend ? Math.min(cand.n_bars, 8) : cand.n_bars)
    const incoming = other(st.cur)
    await loadInto(incoming, nextId)
    const b = e.decks[incoming]
    // Blends lock B to A's tempo; cuts and echoes let B play at its own speed (no pitch change).
    const rate = blend ? cand.tempo_ratio * e.decks[st.cur].rate : 1
    b.setRate(rate)
    b.seek(cand.b_in)
    const start = targetsAt(tech, -1)
    setDeckControls(incoming, { vol: start.b_vol, low: start.b_low, mid: start.b_mid, high: start.b_high, filter: start.b_filter, echo: 0 })
    useStore.setState({ plan, selectedCand: cand.id })
    useAuto.setState({
      next: { plan, cand, tech, period: anA.beat_period, ratio: rate, scheduled: false },
      status: `${tech.name} at ${fmt(cand.a_out)} into ${plan.b.title}`,
    })
  } catch (err) {
    useAuto.setState({ status: `Couldn't plan the next mix: ${(err as Error).message}` })
  } finally {
    preparing = false
  }
}

function fmt(t: number) {
  const m = Math.floor(t / 60), s = Math.floor(t % 60)
  return `${m}:${s < 10 ? '0' : ''}${s}`
}

function tick() {
  const st = useAuto.getState()
  if (st.phase !== 'playing' && st.phase !== 'mixing') return
  const e = engine()
  const A = e.decks[st.cur]
  const posA = A.position()

  // Glide the new master back to its own tempo after a hand-over.
  if (ramp) {
    const p = Math.min(1, (e.ctx.currentTime - ramp.start) / (ramp.beats * ramp.period))
    const r = ramp.from + (1 - ramp.from) * p
    if (Math.abs(e.decks[ramp.deck].rate - r) > 0.0004 || p >= 1) e.decks[ramp.deck].setRate(r)
    if (p >= 1) ramp = null
  }

  const n = st.next
  if (!n) {
    if (!preparing) prepareNext()
    if (!A.playing && posA >= A.duration - 0.1) {
      useAuto.setState({ phase: 'ended', status: 'That was the last song in the queue.' })
      stopTimer()
    }
    return
  }

  const beat = (posA - n.cand.a_out) / n.period
  const inc = other(st.cur)
  const B = e.decks[inc]

  if (!n.scheduled && posA >= n.cand.a_out - 0.12) {
    const when = e.ctx.currentTime + Math.max(0, (n.cand.a_out - posA) / A.rate)
    B.play(when)
    n.scheduled = true
    useAuto.setState({ phase: 'mixing', status: `Mixing: ${n.tech.name}` })
  }

  // Ride every control along the technique's lanes.
  const t = targetsAt(n.tech, beat)
  setDeckControls(st.cur, { vol: t.a_vol, low: t.a_low, mid: t.a_mid, high: t.a_high, filter: t.a_filter, echo: t.a_echo })
  if (n.scheduled) setDeckControls(inc, { vol: t.b_vol, low: t.b_low, mid: t.b_mid, high: t.b_high, filter: t.b_filter, echo: 0 })

  if (n.scheduled && beat > n.tech.beats + (n.tech.id === 'echo_out' ? 6 : 0.5)) {
    // Hand over: the incoming deck becomes the master.
    A.pause()
    setDeckControls(st.cur, defaultControls(0))
    setDeckControls(inc, defaultControls(1))
    const anB = useStore.getState().analyses[st.queue[st.idx + 1]]
    // Small tempo offsets stay (inaudible); bigger ones glide home slowly over 16 bars.
    ramp = Math.abs(n.ratio - 1) > 0.02 ? { start: e.ctx.currentTime, from: n.ratio, deck: inc, beats: 64, period: anB?.beat_period ?? n.period } : null
    useAuto.setState(s => ({
      cur: inc, idx: s.idx + 1, next: null, phase: 'playing',
      history: [...s.history, { from: n.plan.a.id, to: n.plan.b.id, technique: n.tech.name, score: n.cand.score }],
      status: `Now playing ${n.plan.b.title}`,
    }))
  }
}

function startTimer() {
  if (!timer) timer = setInterval(tick, 20)
}
function stopTimer() {
  if (timer) clearInterval(timer)
  timer = null
}

export const automix = {
  async play() {
    const st = useAuto.getState()
    const e = engine()
    await e.resume()
    if (st.phase === 'paused') {
      e.decks[st.cur].play()
      if (st.next?.scheduled) e.decks[other(st.cur)].play()
      useAuto.setState({ phase: st.next?.scheduled ? 'mixing' : 'playing' })
      startTimer()
      return
    }
    if (!st.queue.length) return
    if (st.phase === 'idle' && st.queue.length >= 3 && st.style !== 'quick') {
      // Order the set so every hand-off is harmonically and rhythmically strong.
      useAuto.setState({ phase: 'loading', status: 'Ordering the set for the smoothest hand-offs…' })
      try { const r = await api.orderSet(st.queue); useAuto.setState({ queue: r.order }) } catch { /* keep order */ }
    }
    e.mix.stop()
    e.decks.a.stop(); e.decks.b.stop()
    useStore.setState({ transport: { kind: 'decks' }, locked: true })
    useStore.getState().resetMixer()
    useAuto.setState({ phase: 'loading', idx: st.phase === 'ended' ? 0 : st.idx, cur: 'a', next: null, status: 'Loading…' })
    const idx = useAuto.getState().idx
    const queue = useAuto.getState().queue
    await loadInto('a', queue[idx])
    useStore.setState(s => ({ deck: { ...s.deck, b: null } }))
    setDeckControls('a', defaultControls(1))
    setDeckControls('b', defaultControls(0))
    e.decks.a.setRate(1)
    e.decks.a.play()
    useAuto.setState({ phase: 'playing', status: `Now playing ${useStore.getState().tracks.find(t => t.id === queue[idx])?.title ?? ''}` })
    startTimer()
  },
  pause() {
    const st = useAuto.getState()
    const e = engine()
    e.decks.a.pause(); e.decks.b.pause()
    useAuto.setState({ phase: 'paused', status: 'Paused' })
    stopTimer()
    void st
  },
  stop() {
    stopTimer()
    const e = engine()
    e.decks.a.stop(); e.decks.b.stop()
    ramp = null
    useAuto.setState({ phase: 'idle', next: null, idx: 0, cur: 'a', status: 'Stopped' })
    useStore.setState({ locked: false })
    useStore.getState().resetMixer()
  },
  /** Mix into the next song as soon as possible (echo out on the next 4-bar line). */
  async mixNow(): Promise<void> {
    const st = useAuto.getState()
    if (st.next?.scheduled || st.idx + 1 >= st.queue.length) return
    if (st.next) {
      // Re-cue the incoming deck for an immediate exit.
      const e = engine()
      const anA = await useStore.getState().getAnalysis(st.queue[st.idx])
      const posA = e.decks[st.cur].position()
      const bar = anA.bars.find((b, i) => b > posA + 2 && i % 4 === 0) ?? anA.bars.find(b => b > posA + 1)
      if (!bar) return
      const tech = await getTech('echo_out', 2)
      useAuto.setState({ next: { ...st.next, cand: { ...st.next.cand, a_out: bar }, tech }, status: 'Echoing out on the next line…' })
    } else {
      await prepareNext()
      await sleep(10)
      return automix.mixNow()
    }
  },
}
