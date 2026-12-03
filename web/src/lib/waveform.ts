import type { Analysis, Section } from './types'

export interface Bands { fps: number; n: number; low: Uint8Array; mid: Uint8Array; high: Uint8Array; peak: Uint8Array }

const cache = new WeakMap<Analysis, Bands>()

function b64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function bands(an: Analysis): Bands {
  let b = cache.get(an)
  if (!b) {
    const w = an.waveform
    b = { fps: w.fps, n: w.length, low: b64(w.low), mid: b64(w.mid), high: b64(w.high), peak: b64(w.peak) }
    cache.set(an, b)
  }
  return b
}

export const COLORS = {
  low: '#d93a1f',
  mid: '#ff9a2e',
  high: '#fff0d6',
  a: '#ffb23f',
  b: '#ff4f6d',
  brand: '#ff6b2c',
  grid: 'rgba(255,230,200,0.10)',
  bar: 'rgba(255,230,200,0.22)',
  phrase: 'rgba(255,230,200,0.6)',
}

export const SECTION_COLORS: Record<Section['label'], string> = {
  intro: '#6b4a38',
  build: '#ffb23f',
  drop: '#ff3b3b',
  breakdown: '#c7f05e',
  groove: '#ff6b2c',
  outro: '#6b4a38',
}

/** Camelot wheel colours: each hour of the wheel gets its own hue, like the printed wheel. */
export function camelotColor(code: string | null | undefined, alpha = 1): string {
  if (!code) return `rgba(140,150,170,${alpha})`
  const n = parseInt(code, 10)
  const minor = code.endsWith('A')
  const hue = ((n - 1) * 30 + 140) % 360
  return `hsla(${hue}, ${minor ? 70 : 85}%, ${minor ? 58 : 66}%, ${alpha})`
}

export function fmtTime(t: number | null | undefined): string {
  if (t == null || !isFinite(t)) return '--:--'
  const s = Math.max(0, t)
  const m = Math.floor(s / 60)
  const r = s - m * 60
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`
}

export function setupCanvas(c: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const dpr = window.devicePixelRatio || 1
  const w = Math.round(c.clientWidth * dpr)
  const h = Math.round(c.clientHeight * dpr)
  if (c.width !== w || c.height !== h) {
    c.width = w
    c.height = h
  }
  const ctx = c.getContext('2d')
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
  return ctx
}

/** Draw the 3-band waveform for the time window [t0, t1] into a w x h box. */
export function drawBands(ctx: CanvasRenderingContext2D, b: Bands, t0: number, t1: number, w: number, h: number, mirrored = true, dim = 1) {
  const mid = mirrored ? h / 2 : h
  const scale = mirrored ? h / 2 - 1 : h - 1
  const spp = (t1 - t0) / w
  const layers: [Uint8Array, string, number][] = [[b.low, COLORS.low, 1], [b.mid, COLORS.mid, 0.62], [b.high, COLORS.high, 0.36]]
  for (const [arr, color, k] of layers) {
    ctx.fillStyle = color
    ctx.globalAlpha = (color === COLORS.high ? 0.8 : 0.95) * dim
    for (let x = 0; x < w; x++) {
      const ta = t0 + x * spp
      const i0 = Math.floor(ta * b.fps)
      const i1 = Math.max(i0 + 1, Math.floor((ta + spp) * b.fps))
      if (i1 <= 0 || i0 >= b.n) continue
      let m = 0
      for (let i = Math.max(0, i0); i < Math.min(b.n, i1); i++) if (arr[i] > m) m = arr[i]
      const v = (m / 255) * k * scale
      if (v < 0.5) continue
      if (mirrored) ctx.fillRect(x, mid - v, 1, v * 2)
      else ctx.fillRect(x, mid - v, 1, v)
    }
  }
  ctx.globalAlpha = 1
}
