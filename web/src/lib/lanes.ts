import type { Control, Lane, Technique } from './types'

export const CONTROLS: Control[] = ['a_vol', 'b_vol', 'a_low', 'b_low', 'a_mid', 'b_mid', 'a_high', 'b_high', 'a_filter', 'b_filter', 'a_echo']
export const DEFAULTS: Record<Control, number> = {
  a_vol: 1, b_vol: 0, a_low: 0, b_low: 0, a_mid: 0, b_mid: 0, a_high: 0, b_high: 0, a_filter: 0, b_filter: 0, a_echo: 0,
}

/** Linear interpolation of a lane's breakpoints at `beat` (same as numpy.interp on the server). */
export function sampleLane(lane: Lane | undefined, control: Control, beat: number): number {
  if (!lane || !lane.length) return DEFAULTS[control]
  if (beat <= lane[0][0]) return lane[0][1]
  for (let i = 1; i < lane.length; i++) {
    const [x1, y1] = lane[i]
    if (beat <= x1) {
      const [x0, y0] = lane[i - 1]
      return x1 === x0 ? y1 : y0 + ((y1 - y0) * (beat - x0)) / (x1 - x0)
    }
  }
  return lane[lane.length - 1][1]
}

export function targetsAt(t: Technique, beat: number): Record<Control, number> {
  const out = {} as Record<Control, number>
  for (const c of CONTROLS) out[c] = sampleLane(t.lanes[c], c, beat)
  return out
}

export const CONTROL_LABEL: Record<string, string> = {
  a_vol: 'A fader', b_vol: 'B fader', a_low: 'A bass', b_low: 'B bass', a_mid: 'A mids', b_mid: 'B mids',
  a_high: 'A highs', b_high: 'B highs', a_filter: 'A filter', b_filter: 'B filter', a_echo: 'A echo', b_play: 'Start B',
}
