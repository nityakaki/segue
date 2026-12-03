import { useCallback } from 'react'
import { useStore } from '../store'
import { engine } from '../audio/engine'
import type { ChannelControls, DeckId } from '../audio/engine'
import { COLORS } from '../lib/waveform'
import type { Control } from '../lib/types'
import { Crossfader, Fader, Knob } from './Controls'

const db = (v: number) => (v <= -0.98 ? 'kill' : `${v >= 0 ? '+' : ''}${(v >= 0 ? v * 6 : v * 30).toFixed(1)} dB`)
const filt = (v: number) => (Math.abs(v) < 0.03 ? 'off' : v < 0 ? `low-pass ${Math.round(-v * 100)}%` : `high-pass ${Math.round(v * 100)}%`)

function Strip({ deck }: { deck: DeckId }) {
  const c = useStore(s => s.controls[deck])
  const ghost = useStore(s => s.ghost)
  const locked = useStore(s => s.locked)
  const setControl = useStore(s => s.setControl)
  const color = deck === 'a' ? COLORS.a : COLORS.b
  const g = (k: string) => ghost?.[`${deck}_${k}` as Control]
  const set = (k: keyof ChannelControls) => (v: number) => setControl(deck, k, v)
  const meter = useCallback(() => engine().decks[deck].channel.level(), [deck])

  return (
    <div className={`strip strip-${deck}`}>
      <Knob label="HI" value={c.high} onChange={set('high')} color={color} ghost={g('high')} disabled={locked} format={db} />
      <Knob label="MID" value={c.mid} onChange={set('mid')} color={color} ghost={g('mid')} disabled={locked} format={db} />
      <Knob tour={`${deck}-low`} label="LOW" value={c.low} onChange={set('low')} color={color} ghost={g('low')} disabled={locked} format={db} />
      <Knob label="FILTER" value={c.filter} onChange={set('filter')} color="#f6e7d2" ghost={g('filter')} disabled={locked} format={filt} />
      <Fader tour={`${deck}-vol`} value={c.vol} onChange={set('vol')} color={color} ghost={g('vol')} disabled={locked} meter={meter} />
      <button className={`echo-btn ${c.echo > 0.5 ? 'on' : ''} ${g('echo') && g('echo')! > 0.5 ? 'cue-me' : ''}`} disabled={locked}
        onPointerDown={() => set('echo')(1)} onPointerUp={() => set('echo')(0)} onPointerLeave={() => c.echo > 0.5 && set('echo')(0)}
        title="Hold for echo">ECHO</button>
    </div>
  )
}

export function Mixer() {
  const xfader = useStore(s => s.xfader)
  const setXfader = useStore(s => s.setXfader)
  const locked = useStore(s => s.locked)
  const resetMixer = useStore(s => s.resetMixer)
  return (
    <div className="mixer">
      <div className="mixer-strips">
        <Strip deck="a" />
        <div className="mixer-center">
          <div className="mixer-brand">SEGUE<span>MX-2</span></div>
          <div className="eq-legend"><span>HI</span><span>MID</span><span>LOW</span><span>FX</span></div>
          <button className="btn-ghost tiny" onClick={resetMixer} disabled={locked} title="Reset EQs, filters and faders">RESET</button>
        </div>
        <Strip deck="b" />
      </div>
      <div className="mixer-x">
        <span style={{ color: COLORS.a }}>A</span>
        <Crossfader value={xfader} onChange={setXfader} disabled={locked} />
        <span style={{ color: COLORS.b }}>B</span>
      </div>
    </div>
  )
}
