import { useStore } from '../store'
import type { Candidate, Control, FeatureName, Plan, Technique } from '../lib/types'
import { COLORS, SECTION_COLORS, fmtTime } from '../lib/waveform'
import { sampleLane } from '../lib/lanes'
import { KeyChip } from './Deck'
import { ScoreRing } from './Controls'

export function PlanHeader({ plan }: { plan: Plan }) {
  const c = plan.compatibility
  return (
    <div className="plan-head">
      <ScoreRing value={c.overall} size={64} color="#ff6b2c" label="match" />
      <div className="plan-facts">
        <div className="fact"><span>Keys</span><b><KeyChip code={plan.a.camelot} /> → <KeyChip code={plan.b.camelot} /></b><em>{c.key_move}</em></div>
        <div className="fact"><span>Tempo</span><b className="mono">{plan.a.bpm.toFixed(1)} → {plan.b.bpm.toFixed(1)}</b><em>B {c.stretch_pct >= 0 ? '+' : ''}{c.stretch_pct.toFixed(1)}%</em></div>
        <div className="fact"><span>DJ pair</span><b className="mono">{c.pair_probability != null ? `${Math.round(c.pair_probability * 100)}%` : '—'}</b><em>{c.pair_probability != null ? 'real-set likelihood' : 'model training'}</em></div>
      </div>
    </div>
  )
}

const sectionDot = (label: string) => <i className="sec-dot" style={{ background: SECTION_COLORS[label as keyof typeof SECTION_COLORS] ?? '#666' }} />

export function CandidateRow({ c, selected, onSelect }: { c: Candidate; selected: boolean; onSelect: () => void }) {
  return (
    <button className={`cand ${selected ? 'on' : ''}`} onClick={onSelect}>
      <span className="cand-rank">{c.rank}</span>
      <span className="cand-main">
        <span className="cand-line">
          <b style={{ color: COLORS.a }}>A {fmtTime(c.a_out).replace(/\.\d$/, '')}</b> {sectionDot(c.a_section)}<em>{c.a_section}</em>
          <span className="arrow">→</span>
          <b style={{ color: COLORS.b }}>B {fmtTime(c.b_in).replace(/\.\d$/, '')}</b> {sectionDot(c.b_section)}<em>{c.b_section}</em>
        </span>
        <span className="cand-sub">{c.technique?.name}<i className="sep" />{c.n_bars} bars</span>
      </span>
      <span className="cand-score">
        <span className="bar"><span style={{ width: `${c.score}%` }} /></span>
        <b className="mono">{c.score.toFixed(0)}</b>
      </span>
    </button>
  )
}

export function WhyBars({ c, plan }: { c: Candidate; plan: Plan }) {
  const label = Object.fromEntries(plan.features.map(f => [f.name, f])) as unknown as Record<FeatureName, { label: string; meaning: string }>
  const items = (Object.entries(c.contributions) as [FeatureName, number][]).sort((a, b) => b[1] - a[1])
  const max = Math.max(0.6, ...items.map(([, v]) => Math.abs(v)))
  return (
    <div className="why">
      {items.map(([k, v]) => (
        <div className="why-row" key={k} title={label[k]?.meaning}>
          <span className={`why-label ${k.startsWith('dj_') ? 'learned' : ''}`}>{label[k]?.label ?? k}{k.startsWith('dj_') && <i>ML</i>}</span>
          <span className="why-track">
            <span className="why-zero" />
            <span className={`why-val ${v >= 0 ? 'pos' : 'neg'}`} style={v >= 0 ? { left: '50%', width: `${(v / max) * 50}%` } : { right: '50%', width: `${(-v / max) * 50}%` }} />
          </span>
        </div>
      ))}
    </div>
  )
}

const LANE_ROWS: { c: Control; label: string; color: string; min: number; max: number }[] = [
  { c: 'a_vol', label: 'A fader', color: COLORS.a, min: 0, max: 1 },
  { c: 'a_low', label: 'A bass', color: COLORS.a, min: -1, max: 0 },
  { c: 'a_filter', label: 'A filter', color: COLORS.a, min: -1, max: 1 },
  { c: 'b_vol', label: 'B fader', color: COLORS.b, min: 0, max: 1 },
  { c: 'b_low', label: 'B bass', color: COLORS.b, min: -1, max: 0 },
  { c: 'b_filter', label: 'B filter', color: COLORS.b, min: -1, max: 1 },
]

/** The technique's automation drawn as lanes over beats, with an optional live cursor. */
export function LanesDiagram({ t, beat }: { t: Technique; beat?: number | null }) {
  const rows = LANE_ROWS.filter(r => t.lanes[r.c] || r.c.endsWith('vol'))
  const B0 = -4, B1 = t.beats + 4
  const W = 360, rowH = 22, labelW = 58
  const H = rows.length * rowH + 16
  const x = (b: number) => labelW + ((b - B0) / (B1 - B0)) * (W - labelW - 4)
  return (
    <svg className="lanes" viewBox={`0 0 ${W} ${H}`} width="100%">
      {Array.from({ length: Math.floor((B1 - B0) / 4) + 1 }, (_, i) => B0 + i * 4).map(b => (
        <g key={b}>
          <line x1={x(b)} x2={x(b)} y1={0} y2={H - 14} className={b === 0 ? 'lane-zero' : b % 16 === 0 ? 'lane-bar16' : 'lane-bar'} />
          {(b % 8 === 0) && <text x={x(b)} y={H - 3} className="lane-tick">{b === 0 ? 'B in' : b}</text>}
        </g>
      ))}
      {rows.map((r, i) => {
        const y0 = i * rowH + 3, y1 = y0 + rowH - 6
        const pts: string[] = []
        for (let b = B0; b <= B1; b += 0.25) {
          const v = sampleLane(t.lanes[r.c], r.c, b)
          const yy = y1 - ((v - r.min) / (r.max - r.min)) * (y1 - y0)
          pts.push(`${x(b).toFixed(1)},${yy.toFixed(1)}`)
        }
        return (
          <g key={r.c}>
            <text x={2} y={y0 + rowH / 2} className="lane-label">{r.label}</text>
            <polyline points={`${x(B0)},${y1} ${pts.join(' ')} ${x(B1)},${y1}`} fill={r.color} opacity={0.12} />
            <polyline points={pts.join(' ')} fill="none" stroke={r.color} strokeWidth={1.6} />
          </g>
        )
      })}
      {beat != null && beat >= B0 && beat <= B1 && <line x1={x(beat)} x2={x(beat)} y1={0} y2={H - 14} className="lane-cursor" />}
    </svg>
  )
}

export function useSelected() {
  const plan = useStore(s => s.plan)
  const sel = useStore(s => s.selectedCand)
  return { plan, cand: plan?.candidates.find(c => c.id === sel) }
}
