/**
 * Segue's in-browser DJ mixer, built on the Web Audio API.
 *
 * Per channel:  source -> trim -> EQ low/mid/high -> filter LP -> filter HP -> fader -> xfader -> master
 *                                                          \-> echo send -> delay (feedback) -> master
 * The control units match the Python engine exactly (see segue/engine/techniques.py),
 * so a lane written once drives the offline renderer, this mixer, and the grader.
 */

export type DeckId = 'a' | 'b'

export interface ChannelControls {
  vol: number      // 0..1
  low: number      // -1..1 (kill .. +6 dB)
  mid: number
  high: number
  filter: number   // -1..1
  echo: number     // 0 / 1
  trim: number     // linear gain
}

export const defaultControls = (vol = 1): ChannelControls => ({ vol, low: 0, mid: 0, high: 0, filter: 0, echo: 0, trim: 1 })

export const faderGain = (v: number) => Math.sin(Math.max(0, Math.min(1, v)) * Math.PI / 2)
export const eqDb = (v: number) => (v >= 0 ? v * 6 : v <= -0.98 ? -60 : v * 30)

const lpCutoff = (v: number) => (v < 0 ? 20000 * Math.pow(180 / 20000, Math.min(-v, 1)) : 22000)
const hpCutoff = (v: number) => (v > 0 ? 25 * Math.pow(7000 / 25, Math.min(v, 1)) : 10)

class Channel {
  trim: GainNode
  low: BiquadFilterNode
  mid: BiquadFilterNode
  high: BiquadFilterNode
  lp: BiquadFilterNode
  hp: BiquadFilterNode
  fader: GainNode
  xf: GainNode
  send: GainNode
  delay: DelayNode
  feedback: GainNode
  analyser: AnalyserNode
  private ctx: AudioContext

  constructor(ctx: AudioContext, out: AudioNode) {
    this.ctx = ctx
    this.trim = ctx.createGain()
    this.low = ctx.createBiquadFilter(); this.low.type = 'lowshelf'; this.low.frequency.value = 250
    this.mid = ctx.createBiquadFilter(); this.mid.type = 'peaking'; this.mid.frequency.value = 1000; this.mid.Q.value = 0.7
    this.high = ctx.createBiquadFilter(); this.high.type = 'highshelf'; this.high.frequency.value = 4000
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 22000; this.lp.Q.value = 1.1
    this.hp = ctx.createBiquadFilter(); this.hp.type = 'highpass'; this.hp.frequency.value = 10; this.hp.Q.value = 1.1
    this.fader = ctx.createGain()
    this.xf = ctx.createGain()
    this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 1024
    this.send = ctx.createGain(); this.send.gain.value = 0
    this.delay = ctx.createDelay(4)
    this.feedback = ctx.createGain(); this.feedback.gain.value = 0.55
    const echoHp = ctx.createBiquadFilter(); echoHp.type = 'highpass'; echoHp.frequency.value = 350

    this.trim.connect(this.low).connect(this.mid).connect(this.high).connect(this.lp).connect(this.hp)
    this.hp.connect(this.fader).connect(this.xf).connect(this.analyser).connect(out)
    this.hp.connect(this.send).connect(echoHp).connect(this.delay)
    this.delay.connect(this.feedback).connect(this.delay)
    this.delay.connect(out)
  }

  apply(c: ChannelControls, xfGain: number, beatPeriod: number) {
    const t = this.ctx.currentTime
    const k = 0.012
    this.trim.gain.setTargetAtTime(c.trim, t, k)
    this.low.gain.setTargetAtTime(eqDb(c.low), t, k)
    this.mid.gain.setTargetAtTime(eqDb(c.mid), t, k)
    this.high.gain.setTargetAtTime(eqDb(c.high), t, k)
    this.lp.frequency.setTargetAtTime(lpCutoff(c.filter), t, k)
    this.hp.frequency.setTargetAtTime(hpCutoff(c.filter), t, k)
    this.fader.gain.setTargetAtTime(faderGain(c.vol), t, k)
    this.xf.gain.setTargetAtTime(xfGain, t, k)
    this.send.gain.setTargetAtTime(c.echo > 0.5 ? 0.8 : 0, t, 0.005)
    this.delay.delayTime.setTargetAtTime(Math.min(3.9, beatPeriod * 0.75), t, 0.05)
  }

  level(): number {
    const buf = new Float32Array(this.analyser.fftSize)
    this.analyser.getFloatTimeDomainData(buf)
    let s = 0
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i]
    return Math.sqrt(s / buf.length)
  }
}

export class Deck {
  id: DeckId
  buffer: AudioBuffer | null = null
  trackId: string | null = null
  rate = 1
  private src: AudioBufferSourceNode | null = null
  private startedCtx = 0
  private startedPos = 0
  private ctx: AudioContext
  channel: Channel
  onEnded?: () => void
  /** Active loop in track seconds (beat-quantized by the UI), or null. */
  loop: { start: number; end: number; beats: number } | null = null
  /** Four hot-cue slots, in track seconds. */
  cues: (number | null)[] = [null, null, null, null]
  private nudgeBase: number | null = null

  constructor(id: DeckId, ctx: AudioContext, channel: Channel) {
    this.id = id
    this.ctx = ctx
    this.channel = channel
  }

  get playing() { return this.src !== null }
  get duration() { return this.buffer?.duration ?? 0 }

  position(): number {
    if (!this.src) return this.startedPos
    const raw = this.startedPos + Math.max(0, this.ctx.currentTime - this.startedCtx) * this.rate
    const L = this.loop
    if (L && raw >= L.end) return L.start + ((raw - L.start) % (L.end - L.start))
    return raw
  }

  load(buffer: AudioBuffer, trackId: string) {
    this.stop()
    this.buffer = buffer
    this.trackId = trackId
    this.startedPos = 0
    this.rate = 1
    this.loop = null
    this.cues = [null, null, null, null]
  }

  /** Start playback at ctx time `when` (defaults to now). */
  play(when?: number) {
    if (!this.buffer || this.src) return
    const at = Math.max(when ?? this.ctx.currentTime, this.ctx.currentTime)
    const src = this.ctx.createBufferSource()
    src.buffer = this.buffer
    src.playbackRate.value = this.rate
    if (this.loop) { src.loop = true; src.loopStart = this.loop.start; src.loopEnd = this.loop.end }
    src.connect(this.channel.trim)
    const offset = Math.max(0, Math.min(this.startedPos, this.buffer.duration - 0.01))
    src.start(at, offset)
    src.onended = () => {
      if (this.src === src) {
        this.startedPos = this.position()
        this.src = null
        this.onEnded?.()
      }
    }
    this.src = src
    this.startedCtx = at
    this.startedPos = offset
  }

  pause() {
    if (!this.src) return
    const pos = this.position()
    const s = this.src
    this.src = null
    s.onended = null
    try { s.stop() } catch { /* already stopped */ }
    this.startedPos = pos
  }

  stop() {
    this.pause()
    this.startedPos = 0
    this.loop = null
  }

  /** Engage a loop from `start` lasting `beats` beats, or pass null to release it. */
  setLoop(start: number | null, end?: number, beats = 0) {
    const pos = this.position()
    const was = this.playing
    this.pause()
    this.loop = start === null || end === undefined ? null : { start, end, beats }
    this.startedPos = this.loop && (pos < this.loop.start || pos >= this.loop.end) ? this.loop.start : pos
    if (was) this.play()
  }

  setCue(i: number, t: number | null) { this.cues = this.cues.map((c, k) => (k === i ? t : c)) }

  /** Pitch-bend while a nudge button is held (how DJs fix drifting beats). */
  nudge(dir: -1 | 0 | 1) {
    if (dir === 0) {
      if (this.nudgeBase !== null) this.setRate(this.nudgeBase)
      this.nudgeBase = null
      return
    }
    if (this.nudgeBase === null) this.nudgeBase = this.rate
    this.setRate(this.nudgeBase * (1 + dir * 0.03))
  }

  seek(t: number) {
    const was = this.playing
    this.pause()
    this.startedPos = Math.max(0, Math.min(t, this.duration))
    if (was) this.play()
  }

  setRate(r: number) {
    const pos = this.position()
    this.rate = r
    if (this.src) {
      this.startedPos = pos
      this.startedCtx = this.ctx.currentTime
      this.src.playbackRate.setValueAtTime(r, this.ctx.currentTime)
    }
  }
}

/** Plays a rendered mix file through the master bus (Auto DJ). */
export class MixPlayer {
  buffer: AudioBuffer | null = null
  url: string | null = null
  private src: AudioBufferSourceNode | null = null
  private started = 0
  private offset = 0
  private ctx: AudioContext
  private out: AudioNode
  onEnded?: () => void

  constructor(ctx: AudioContext, out: AudioNode) {
    this.ctx = ctx
    this.out = out
  }

  get playing() { return this.src !== null }
  get duration() { return this.buffer?.duration ?? 0 }
  position() { return this.src ? this.offset + this.ctx.currentTime - this.started : this.offset }

  set(buffer: AudioBuffer, url: string) {
    this.stop()
    this.buffer = buffer
    this.url = url
  }

  play(from?: number) {
    if (!this.buffer) return
    this.pause()
    if (from !== undefined) this.offset = from
    if (this.offset >= this.buffer.duration - 0.05) this.offset = 0
    const s = this.ctx.createBufferSource()
    s.buffer = this.buffer
    s.connect(this.out)
    s.start(0, this.offset)
    s.onended = () => {
      if (this.src === s) {
        this.offset = this.buffer?.duration ?? 0
        this.src = null
        this.onEnded?.()
      }
    }
    this.src = s
    this.started = this.ctx.currentTime
  }

  pause() {
    if (!this.src) return
    const p = this.position()
    const s = this.src
    this.src = null
    s.onended = null
    try { s.stop() } catch { /* noop */ }
    this.offset = p
  }

  stop() {
    this.pause()
    this.offset = 0
  }

  seek(t: number) {
    const was = this.playing
    this.pause()
    this.offset = Math.max(0, t)
    if (was) this.play()
  }
}

class AudioEngine {
  ctx: AudioContext
  master: GainNode
  masterAnalyser: AnalyserNode
  decks: Record<DeckId, Deck>
  mix: MixPlayer
  private buffers = new Map<string, Promise<AudioBuffer>>()

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' })
    this.master = this.ctx.createGain()
    const limiter = this.ctx.createDynamicsCompressor()
    limiter.threshold.value = -3; limiter.knee.value = 2; limiter.ratio.value = 12
    limiter.attack.value = 0.002; limiter.release.value = 0.12
    this.masterAnalyser = this.ctx.createAnalyser()
    this.masterAnalyser.fftSize = 2048
    this.master.connect(limiter).connect(this.masterAnalyser).connect(this.ctx.destination)
    this.decks = {
      a: new Deck('a', this.ctx, new Channel(this.ctx, this.master)),
      b: new Deck('b', this.ctx, new Channel(this.ctx, this.master)),
    }
    this.mix = new MixPlayer(this.ctx, this.master)
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume()
  }

  fetchBuffer(url: string): Promise<AudioBuffer> {
    let p = this.buffers.get(url)
    if (!p) {
      p = fetch(url).then(r => {
        if (!r.ok) throw new Error(`Could not load audio (${r.status})`)
        return r.arrayBuffer()
      }).then(b => this.ctx.decodeAudioData(b))
      p.catch(() => this.buffers.delete(url))
      this.buffers.set(url, p)
    }
    return p
  }

  /** Apply both channels' controls and the crossfader (-1 = A, +1 = B). */
  apply(a: ChannelControls, b: ChannelControls, xfader: number, beatPeriod: number) {
    const ga = xfader <= 0 ? 1 : Math.cos(xfader * Math.PI / 2)
    const gb = xfader >= 0 ? 1 : Math.cos(-xfader * Math.PI / 2)
    this.decks.a.channel.apply(a, ga, beatPeriod)
    this.decks.b.channel.apply(b, gb, beatPeriod)
  }

  stopAll() {
    this.decks.a.pause()
    this.decks.b.pause()
    this.mix.pause()
  }
}

let _engine: AudioEngine | null = null
export const engine = () => (_engine ??= new AudioEngine())
