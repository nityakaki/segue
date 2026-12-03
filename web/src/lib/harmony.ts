/** Client-side mirror of segue/engine/harmony.compatibility for instant library hints. */
export function keyCompat(a?: string | null, b?: string | null): { score: number; label: string } {
  if (!a || !b) return { score: 0, label: '' }
  const na = parseInt(a, 10), la = a.slice(-1)
  const nb = parseInt(b, 10), lb = b.slice(-1)
  const step = (((nb - na) % 12) + 12) % 12
  const dist = Math.min(step, 12 - step)
  if (dist === 0 && la === lb) return { score: 1, label: 'Same key' }
  if (dist === 1 && la === lb) return { score: 0.9, label: 'Adjacent' }
  if (dist === 0) return { score: 0.85, label: 'Relative' }
  if ((la === 'B' && lb === 'A' && step === 9) || (la === 'A' && lb === 'B' && step === 3)) return { score: 0.6, label: 'Parallel' }
  if (step === 7 && la === lb) return { score: 0.7, label: 'Energy boost' }
  if (dist === 2 && la === lb) return { score: 0.55, label: '2 steps' }
  if (dist === 1) return { score: 0.5, label: 'Diagonal' }
  return { score: 0.15, label: 'Clash' }
}

export function tempoGap(a?: number | null, b?: number | null): number | null {
  if (!a || !b) return null
  let r = a / b
  while (r > 1.42) r /= 2
  while (r < 0.7) r *= 2
  return (r - 1) * 100
}
