import { useEffect, useLayoutEffect, useMemo, useState } from 'react'

import { useStore } from '../store'
import { engine } from '../audio/engine'
import { api } from '../lib/api'
import type { Track } from '../lib/types'
import { Shell } from '../components/Shell'
import { Waveforms } from '../components/Waveforms'
import { DeckPanel, Artwork, KeyChip, PhaseMeter } from '../components/Deck'
import { Mixer } from '../components/Mixer'
import { SongPicker } from '../components/SongPicker'
import { useDemo } from '../lib/demo'

interface Step {
  target: string | null
  title: string
  text: string | (() => string)
  done?: () => boolean
  enter?: () => void
}

const st = () => useStore.getState()
const cand = () => { const s = st(); return s.plan?.candidates.find(c => c.id === s.selectedCand) }
const an = (d: 'a' | 'b') => { const s = st(); const id = s.deck[d]; return id ? s.analyses[id] : undefined }

function barsToMix(): number | null {
  const c = cand(), a = an('a')
  if (!c || !a) return null
  return (c.a_out - engine().decks.a.position()) / (4 * a.beat_period)
}

const STEPS: Step[] = [
  { target: null, title: 'Welcome to the decks', text: 'This is a real two-deck DJ setup: two players, a mixer in the middle, waveforms on top. Segue will pop up and show you exactly where to click. Ready?' },
  { target: 'track-pick', title: 'Load your first song', text: 'Press A next to a song to load it onto deck A, the left player. Pick one you like.', done: () => !!st().deck.a },
  { target: 'track-pick', title: 'Now load song B', text: 'Press B next to a different song. Segue sorted the list so the best match for deck A is on top.', done: () => !!st().deck.b && st().deck.b !== st().deck.a },
  { target: 'a-play', title: 'Start deck A', text: 'Press PLAY on deck A. This song is what the crowd is hearing.', done: () => engine().decks.a.playing },
  { target: 'waveforms', title: 'Read the waveforms', text: 'Each line is a beat; the bright lines are phrase starts. The tag on A marks MIX OUT: where Segue says to start the next song. On B, MIX IN marks where song B should begin.' },
  { target: 'b-sync', title: 'Match the tempo', text: 'Press SYNC on deck B. It speeds B up or slows it down until both songs run at the same BPM, so the kick drums line up.', done: () => {
      const a = an('a'), b = an('b'); const e = engine()
      return !!a && !!b && Math.abs(a.bpm * e.decks.a.rate - b.bpm * e.decks.b.rate) < 0.15 } },
  { target: 'b-cue', title: 'Cue song B', text: 'Press CUE on deck B. It jumps B to its MIX IN point, the first beat of a phrase.', done: () => { const c = cand(); return !!c && Math.abs(engine().decks.b.position() - c.b_in) < 0.15 } },
  { target: 'b-low', title: 'Take out B’s bass', text: 'Drag B’s LOW knob all the way down. When B comes in you’ll only hear its drums and melody, so the two basslines never fight.', done: () => st().controls.b.low < -0.9 },
  { target: 'b-vol', title: 'Pull B’s fader down', text: 'Drag B’s channel fader to the bottom. B will start silently and you’ll fade it in.', done: () => st().controls.b.vol < 0.06 },
  { target: 'b-play', title: 'Drop B on the one', text: () => {
      const n = barsToMix()
      return n === null ? 'Press PLAY on deck B when A reaches MIX OUT.'
        : n > 0.25 ? `Watch deck A. In ${Math.ceil(n)} bar${Math.ceil(n) === 1 ? '' : 's'} it reaches MIX OUT. Press PLAY on deck B exactly then.`
        : 'NOW! Press PLAY on deck B.' },
    enter: () => {
      const c = cand(), a = an('a'); const e = engine()
      if (c && a && e.decks.a.position() < c.a_out - 12 * 4 * a.beat_period) e.decks.a.seek(c.a_out - 4 * 4 * a.beat_period)
      if (!e.decks.a.playing) e.decks.a.play()
    },
    done: () => engine().decks.b.playing },
  { target: 'b-vol', title: 'Fade B in', text: 'Slowly push B’s fader up over the next few bars. Listen to its hi-hats join A.', done: () => st().controls.b.vol > 0.85 },
  { target: 'a-low', title: 'Swap the basslines', text: 'On a downbeat, turn A’s LOW all the way down… then bring B’s LOW back to the middle (double-click it).', done: () => st().controls.a.low < -0.9 && Math.abs(st().controls.b.low) < 0.12 },
  { target: 'a-vol', title: 'Fade A out', text: 'Bring A’s fader down. Song B now has the floor.', done: () => st().controls.a.vol < 0.06 },
  { target: null, title: 'You just mixed on real decks.', text: 'That was a full bass-swap transition: load, sync, cue, kill the bass, drop on the one, blend, swap, fade. Keep playing, or head to Practice for drills.' },
]

function Tour({ onExit }: { onExit: () => void }) {
  const [i, setI] = useState(0)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [, tick] = useState(0)
  const step = STEPS[i]

  useEffect(() => { step.enter?.() }, [i]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const id = setInterval(() => {
      tick(x => x + 1)
      if (step.done?.()) setTimeout(() => setI(n => (n === i ? Math.min(n + 1, STEPS.length - 1) : n)), 450)
    }, 120)
    return () => clearInterval(id)
  }, [i, step])
  useLayoutEffect(() => {
    const upd = () => {
      const el = step.target ? document.querySelector(`[data-tour="${step.target}"]`) : null
      setRect(el ? el.getBoundingClientRect() : null)
    }
    upd()
    const id = setInterval(upd, 200)
    window.addEventListener('resize', upd)
    return () => { clearInterval(id); window.removeEventListener('resize', upd) }
  }, [i, step.target])

  const pad = 10
  const text = typeof step.text === 'function' ? step.text() : step.text
  const vw = window.innerWidth, vh = window.innerHeight
  let bx = vw / 2 - 180, by = vh / 2 - 90
  if (rect) {
    const below = rect.bottom + 200 < vh
    by = below ? rect.bottom + pad + 16 : Math.max(16, rect.top - pad - 16 - 170)
    bx = Math.min(vw - 376, Math.max(16, rect.left + rect.width / 2 - 180))
  }
  const urgent = step.target === 'b-play' && (barsToMix() ?? 9) < 0.3

  return (
    <div className="tour">
      {rect ? (
        <div className={`tour-spot ${urgent ? 'urgent' : ''}`} style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
      ) : <div className="tour-dim" />}
      <div className={`tour-bubble ${urgent ? 'urgent' : ''}`} style={{ left: bx, top: by }}>
        <div className="tb-step num">{i + 1} / {STEPS.length}</div>
        <b>{step.title}</b>
        <p>{text}</p>
        <div className="tb-actions">
          {!step.done && i < STEPS.length - 1 && <button className="btn primary sm" onClick={() => setI(i + 1)}>{i === 0 ? 'Let’s go' : 'Got it'}</button>}
          {step.done && <span className="tb-wait">Waiting for you…</span>}
          {i === STEPS.length - 1 ? <button className="btn primary sm" onClick={onExit}>Finish</button>
            : <button className="tb-skip" onClick={onExit}>End tour</button>}
        </div>
      </div>
    </div>
  )
}

function TrackPick({ onSearch }: { onSearch: (q: string, d: 'a' | 'b') => void }) {
  const tracks = useStore(s => s.tracks)
  const deck = useStore(s => s.deck)
  const loadDeck = useStore(s => s.loadDeck)
  const [q, setQ] = useState('')
  const a = tracks.find(t => t.id === deck.a)
  const list = useMemo(() => {
    const f = q.trim().toLowerCase()
    const ready = tracks.filter(t => t.status === 'ready' && (!f || `${t.title} ${t.artist ?? ''}`.toLowerCase().includes(f)))
    if (!a?.camelot || !a.bpm) return ready
    const fit = (t: Track) => {
      if (!t.camelot || !t.bpm) return 0
      const g = Math.abs(a.bpm! / t.bpm - 1) * 100
      const ka = parseInt(a.camelot!), kb = parseInt(t.camelot)
      const d = Math.min((ka - kb + 12) % 12, (kb - ka + 12) % 12)
      return (d === 0 ? 1 : d === 1 ? 0.85 : 0.3) - g / 20
    }
    return [...ready].sort((x, y) => fit(y) - fit(x))
  }, [tracks, a, q])
  const target: 'a' | 'b' = deck.a ? 'b' : 'a'
  return (
    <div className="trackpick-wrap">
    <div className="tp-search">
      <input className="input" value={q} onChange={e => setQ(e.target.value)} placeholder="Search your songs, or any song to add it" />
      <button className="btn sm" onClick={() => onSearch(q, 'a')}>Find more for A</button>
      <button className="btn sm" onClick={() => onSearch(q, 'b')}>Find more for B</button>
    </div>
    <div className="trackpick" data-tour="track-pick">
      {!list.length && q.trim() && (
        <button className="tp-empty" onClick={() => onSearch(q, target)}>“{q}” isn’t in your library yet. Search Deezer and Audius and add it to deck {target.toUpperCase()} →</button>
      )}
      {list.slice(0, 40).map(t => (
        <div key={t.id} className={`tp-row ${deck.a === t.id ? 'on-a' : ''} ${deck.b === t.id ? 'on-b' : ''}`}>
          <Artwork src={t.artwork} seed={t.id} size={30} />
          <span className="tp-main"><b>{t.title}</b><em>{t.artist ?? ''}{t.is_preview ? '  (30 s preview)' : ''}</em></span>
          <span className="num">{t.bpm?.toFixed(0)}</span>
          <KeyChip code={t.camelot} />
          <button className="tp-load a" onClick={() => loadDeck('a', t.id)}>A</button>
          <button className="tp-load b" onClick={() => loadDeck('b', t.id)}>B</button>
        </div>
      ))}
    </div>
    </div>
  )
}

export function Decks() {
  const [touring, setTouring] = useState(() => !useDemo.getState().on)
  const [picker, setPicker] = useState<{ deck: 'a' | 'b'; q: string } | null>(null)
  const loadDeck = useStore(s => s.loadDeck)
  useEffect(() => {
    const s = useStore.getState()
    s.resetMixer()
    s.setGhost(null)
    useStore.setState({ locked: false, transport: { kind: 'decks' } })
    const e = engine()
    e.mix.stop()
    return () => { e.decks.a.pause(); e.decks.b.pause() }
  }, [])
  useEffect(() => { api.tracks() }, [])
  return (
    <Shell theme="studio">
      <div className="decks-page">
        <div className="decks-top">
          
          <div className="lt-title"><span>Real decks</span><b>The full setup</b></div>
          {!touring && <button className="btn ghost sm" onClick={() => setTouring(true)}>Restart the guided tour</button>}
        </div>
        <div data-tour="waveforms"><Waveforms /></div>
        <PhaseMeter />
        <div className="console pro-console">
          <DeckPanel deck="a" pro onAdd={() => setPicker({ deck: 'a', q: '' })} />
          <Mixer />
          <DeckPanel deck="b" pro onAdd={() => setPicker({ deck: 'b', q: '' })} />
        </div>
        <TrackPick onSearch={(q, d) => setPicker({ deck: d, q })} />
      </div>
      {touring && <Tour onExit={() => setTouring(false)} />}
      {picker && (
        <SongPicker title={`Add a song to deck ${picker.deck.toUpperCase()}`} initialQuery={picker.q} initialTab={picker.q ? 'deezer' : 'library'}
          after={picker.deck === 'b' ? useStore.getState().deck.a : null}
          onClose={() => setPicker(null)} onPick={([id]) => { loadDeck(picker.deck, id); setPicker(null) }} />
      )}
    </Shell>
  )
}
