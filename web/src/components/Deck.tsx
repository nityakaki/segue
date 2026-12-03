import { useEffect, useRef, useState } from 'react'
import { deckPositions, useStore } from '../store'
import { engine } from '../audio/engine'
import type { DeckId } from '../audio/engine'
import { COLORS, camelotColor, fmtTime } from '../lib/waveform'
import { Spinner } from './Controls'

function useTicker(ms = 100) {
  const [, set] = useState(0)
  useEffect(() => {
    const id = setInterval(() => set(x => x + 1), ms)
    return () => clearInterval(id)
  }, [ms])
}

export function KeyChip({ code, title }: { code: string | null | undefined; title?: string }) {
  if (!code) return <span className="keychip muted">--</span>
  return <span className="keychip" title={title} style={{ background: camelotColor(code, 0.18), color: camelotColor(code), borderColor: camelotColor(code, 0.45) }}>{code}</span>
}

export function Artwork({ src, size = 56, seed }: { src: string | null | undefined; size?: number; seed: string }) {
  const hue = [...seed].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7)
  return src
    ? <img className="art" src={src} width={size} height={size} alt="" />
    : <div className="art art-gen" style={{ width: size, height: size, background: `conic-gradient(from ${hue}deg, hsl(${hue} 80% 55%), hsl(${(hue + 90) % 360} 80% 45%), hsl(${(hue + 200) % 360} 75% 40%), hsl(${hue} 80% 55%))` }} />
}

export function DeckPanel({ deck, pro = false, onAdd }: { deck: DeckId; pro?: boolean; onAdd?: () => void }) {
  useTicker(80)
  const id = useStore(s => s.deck[deck])
  const loading = useStore(s => s.deckLoading[deck])
  const track = useStore(s => s.tracks.find(t => t.id === id))
  const an = useStore(s => (id ? s.analyses[id] : undefined))
  const other = useStore(s => s.deck[deck === 'a' ? 'b' : 'a'])
  const otherAn = useStore(s => (other ? s.analyses[other] : undefined))
  const transport = useStore(s => s.transport)
  const locked = useStore(s => s.locked)
  const plan = useStore(s => s.plan)
  const sel = useStore(s => s.selectedCand)
  const e = engine()
  const d = e.decks[deck]
  const color = deck === 'a' ? COLORS.a : COLORS.b
  const pos = deckPositions()[deck] ?? 0
  const isMix = transport.kind === 'mix'
  const rate = isMix ? (deck === 'b' ? transport.render.tempo_ratio : 1) : d.rate
  const playing = isMix ? e.mix.playing : d.playing
  const bpm = an ? an.bpm * rate : null
  const flash = useRef(0)

  const cand = plan?.candidates.find(c => c.id === sel)
  const cuePoint = cand && plan && id === (deck === 'a' ? plan.a.id : plan.b.id)
    ? (deck === 'a' ? Math.max(0, cand.a_out - 16 * (an?.beat_period ?? 0.5)) : cand.b_in) : 0

  const sync = () => {
    if (!an || !otherAn) return
    const target = otherAn.bpm * e.decks[deck === 'a' ? 'b' : 'a'].rate
    let r = target / an.bpm
    while (r > 1.42) r /= 2
    while (r < 0.7) r *= 2
    d.setRate(r)
    flash.current = Date.now()
  }

  const toggle = async () => {
    await e.resume()
    const override = useStore.getState().bPlayOverride
    if (deck === 'b' && override && !d.playing) { override(); return }
    if (d.playing) { d.pause(); return }
    // Quantize: if the other deck is playing, start exactly on its next beat so the kicks line up.
    const o = e.decks[deck === 'a' ? 'b' : 'a']
    if (useStore.getState().quantize && o.playing && otherAn && an) {
      const k = (o.position() - otherAn.grid_offset) / otherAn.beat_period
      const next = Math.ceil(k - 0.02)
      d.play(e.ctx.currentTime + ((next - k) * otherAn.beat_period) / o.rate)
    } else d.play()
  }

  const disabled = !an || isMix || locked
  const synced = !!otherAn && !!an && Math.abs(an.bpm * d.rate - otherAn.bpm * e.decks[deck === 'a' ? 'b' : 'a'].rate) < 0.05

  return (
    <div className={`deck deck-${deck}`} style={{ ['--accent' as string]: color }}>
      <div className="deck-head">
        <div className="deck-letter">{deck.toUpperCase()}</div>
        {track ? <Artwork src={track.artwork} seed={track.id} size={52} /> : <div className="art art-empty" />}
        <div className="deck-title">
          {loading ? <span className="muted"><Spinner /> Loading…</span> : track ? (
            <>
              <div className="t-title" title={track.title}>{track.title}</div>
              <div className="t-artist">{track.artist ?? 'Unknown artist'}{track.is_preview ? <span className="badge">30s preview</span> : null}</div>
            </>
          ) : onAdd ? <button className="btn sm" onClick={onAdd}>+ Add a song</button> : <span className="muted">Load a song from the library</span>}
        </div>
      </div>
      <div className="deck-stats">
        <div className="stat">
          <span className="stat-label">BPM</span>
          <span className="stat-big mono">{bpm ? bpm.toFixed(1) : '--.-'}</span>
          <span className={`stat-sub mono ${Math.abs(rate - 1) > 0.0005 ? 'hot' : ''}`}>{rate >= 1 ? '+' : ''}{((rate - 1) * 100).toFixed(2)}%</span>
        </div>
        <div className="stat">
          <span className="stat-label">KEY</span>
          <KeyChip code={an?.camelot} title={an ? `${an.key}, confidence ${Math.round(an.key_confidence * 100)}%` : ''} />
          <span className="stat-sub">{an?.key ?? ''}</span>
        </div>
        <div className="stat">
          <span className="stat-label">TIME</span>
          <span className="stat-big mono">{fmtTime(pos)}</span>
          <span className="stat-sub mono">−{fmtTime(an ? an.duration - pos : null)}</span>
        </div>
      </div>
      <div className="deck-transport">
        <button data-tour={`${deck}-cue`} className="btn-round cue" disabled={disabled} onClick={() => d.seek(cuePoint)} title="Jump to the cue point">CUE</button>
        <button data-tour={`${deck}-play`} className={`btn-round play ${playing ? 'on' : ''}`} disabled={disabled} onClick={toggle} title="Play / pause">
          {playing ? <svg viewBox="0 0 24 24" width="20"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" /></svg>
            : <svg viewBox="0 0 24 24" width="20"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" /></svg>}
        </button>
        <button data-tour={`${deck}-sync`} className={`btn-pill ${synced ? 'on' : ''}`} disabled={disabled || !otherAn} onClick={sync} title="Match this deck's tempo to the other deck">SYNC</button>
        <button className="btn-pill" disabled={disabled} onClick={() => d.setRate(1)} title="Reset tempo">RESET</button>
        {pro && (
          <span className="nudge">
            <button disabled={disabled} onPointerDown={() => d.nudge(-1)} onPointerUp={() => d.nudge(0)} onPointerLeave={() => d.nudge(0)} title="Hold to slow down (pull the beat back)">◀</button>
            <em>NUDGE</em>
            <button disabled={disabled} onPointerDown={() => d.nudge(1)} onPointerUp={() => d.nudge(0)} onPointerLeave={() => d.nudge(0)} title="Hold to speed up (push the beat forward)">▶</button>
          </span>
        )}
      </div>
      {pro && an && <ProControls deck={deck} disabled={disabled} />}
    </div>
  )
}

/** Hot cues, beat-quantized loops and the pitch fader: the controls a working DJ reaches for. */
function ProControls({ deck, disabled }: { deck: DeckId; disabled: boolean }) {
  const id = useStore(s => s.deck[deck])
  const an = useStore(s => (id ? s.analyses[id] : undefined))
  const d = engine().decks[deck]
  if (!an) return null
  const snap = (t: number) => {
    const k = Math.round((t - an.grid_offset) / an.beat_period)
    return an.grid_offset + k * an.beat_period
  }
  const loopBeats = d.loop?.beats ?? 0
  const toggleLoop = (beats: number) => {
    if (loopBeats === beats) { d.setLoop(null); return }
    const start = snap(d.position() - an.beat_period * 0.25)
    d.setLoop(start, start + beats * an.beat_period, beats)
  }
  const cue = (i: number, e: React.MouseEvent) => {
    const c = d.cues[i]
    if (e.shiftKey || e.altKey) { d.setCue(i, null); return }
    if (c === null) d.setCue(i, snap(d.position()))
    else d.seek(c)
  }
  const pitch = (d.rate - 1) * 100
  return (
    <div className="pro">
      <div className="pro-group">
        <span className="pro-label">Hot cues</span>
        <div className="pads">
          {d.cues.map((c, i) => (
            <button key={i} disabled={disabled} className={`hotcue h${i} ${c !== null ? 'set' : ''}`} onClick={e => cue(i, e)}
              title={c === null ? 'Set a hot cue here' : `Jump to ${c.toFixed(1)}s (shift-click to clear)`}>
              {String.fromCharCode(65 + i)}{c !== null && <em className="num">{Math.floor(c / 60)}:{String(Math.floor(c % 60)).padStart(2, '0')}</em>}
            </button>
          ))}
        </div>
      </div>
      <div className="pro-group">
        <span className="pro-label">Beat loop</span>
        <div className="pads">
          {[1, 2, 4, 8].map(b => (
            <button key={b} disabled={disabled} className={`looppad ${loopBeats === b ? 'on' : ''}`} onClick={() => toggleLoop(b)} title={`Loop ${b} beat${b > 1 ? 's' : ''}`}>{b}</button>
          ))}
        </div>
      </div>
      <div className="pro-group pitch">
        <span className="pro-label">Pitch <b className="num">{pitch >= 0 ? '+' : ''}{pitch.toFixed(2)}%</b></span>
        <input type="range" min={-8} max={8} step={0.01} value={pitch} disabled={disabled} onChange={e => d.setRate(1 + Number(e.target.value) / 100)} onDoubleClick={() => d.setRate(1)} />
      </div>
    </div>
  )
}

/** How far apart the two decks' beats are right now. Centred = kicks land together. */
export function PhaseMeter() {
  useTicker(40)
  const ids = useStore(s => s.deck)
  const anA = useStore(s => (ids.a ? s.analyses[ids.a] : undefined))
  const anB = useStore(s => (ids.b ? s.analyses[ids.b] : undefined))
  const e = engine()
  const live = anA && anB && e.decks.a.playing && e.decks.b.playing
  let off = 0, ms = 0
  if (live) {
    const pa = ((e.decks.a.position() - anA.grid_offset) / anA.beat_period) % 1
    const pb = ((e.decks.b.position() - anB.grid_offset) / anB.beat_period) % 1
    off = ((pb - pa + 1.5) % 1) - 0.5
    ms = off * (anA.beat_period / e.decks.a.rate) * 1000
  }
  const tone = !live ? '' : Math.abs(ms) < 25 ? 'lock' : Math.abs(ms) < 70 ? 'near' : 'off'
  return (
    <div className={`phase ${tone}`}>
      <span className="pro-label">Beat phase</span>
      <div className="phase-track">
        {Array.from({ length: 21 }, (_, i) => <i key={i} className={i === 10 ? 'mid' : ''} />)}
        {live && <b style={{ left: `${50 + off * 100}%` }} />}
      </div>
      <span className="phase-read num">{!live ? 'both decks playing to read' : Math.abs(ms) < 25 ? 'LOCKED' : `${ms > 0 ? 'B ahead' : 'B behind'} ${Math.abs(ms).toFixed(0)} ms`}</span>
    </div>
  )
}
