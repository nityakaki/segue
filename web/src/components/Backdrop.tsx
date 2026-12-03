/**
 * The recurring motif: a DJ controller drawn in light, sitting behind every page.
 * Two jog wheels turn slowly at the edges, the mixer glows in the middle.
 * Pure SVG + CSS animation, so it costs almost nothing.
 */
function Jog({ cx, cy, r, dir }: { cx: number; cy: number; r: number; dir: 1 | -1 }) {
  const ticks = Array.from({ length: 72 }, (_, i) => i * 5)
  return (
    <g className={`bd-jog ${dir < 0 ? 'rev' : ''}`} style={{ transformOrigin: `${cx}px ${cy}px` }}>
      <circle cx={cx} cy={cy} r={r} className="bd-ring" />
      <circle cx={cx} cy={cy} r={r * 0.86} className="bd-ring faint" />
      {[0.72, 0.62, 0.52, 0.42].map(k => <circle key={k} cx={cx} cy={cy} r={r * k} className="bd-groove" />)}
      <circle cx={cx} cy={cy} r={r * 0.2} className="bd-label" />
      {ticks.map(a => {
        const rad = (a * Math.PI) / 180
        const long = a % 30 === 0
        const r1 = r * (long ? 0.9 : 0.93), r2 = r * 0.98
        return <line key={a} x1={cx + r1 * Math.cos(rad)} y1={cy + r1 * Math.sin(rad)} x2={cx + r2 * Math.cos(rad)} y2={cy + r2 * Math.sin(rad)} className={long ? 'bd-tick long' : 'bd-tick'} />
      })}
      <line x1={cx} y1={cy - r * 0.2} x2={cx} y2={cy - r * 0.98} className="bd-marker" />
    </g>
  )
}

// Disco-ball light specks scattered over the room (fixed seed so they don't jump between pages).
const SPECKS = Array.from({ length: 46 }, (_, i) => {
  const r = (n: number) => ((Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1 + 1) % 1
  return [r(1) * 100, r(2) * 100, r(3) * 7, 5 + r(4) * 6]
})

export function Backdrop({ intensity = 1 }: { intensity?: number }) {
  const W = 1600, H = 900
  const knobs = [0, 1, 2, 3]
  return (
    <div className="backdrop" style={{ opacity: intensity }} aria-hidden>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice">
        <Jog cx={250} cy={560} r={300} dir={1} />
        <Jog cx={1350} cy={560} r={300} dir={-1} />
        {/* mixer */}
        <g className="bd-mixer">
          {[700, 900].map((x, ch) => (
            <g key={x}>
              {knobs.map(k => <circle key={k} cx={x} cy={300 + k * 70} r={22} className="bd-knob" />)}
              <line x1={x} y1={600} x2={x} y2={790} className="bd-slot" />
              <rect x={x - 20} y={ch === 0 ? 640 : 700} width={40} height={14} rx={7} className="bd-cap" />
            </g>
          ))}
          <line x1={720} y1={840} x2={880} y2={840} className="bd-slot" />
          <rect x={782} y={833} width={36} height={14} rx={7} className="bd-cap" />
          {Array.from({ length: 16 }, (_, i) => (
            <rect key={i} x={792} y={590 - i * 14} width={16} height={8} rx={4} className={`bd-led l${i % 16}`} />
          ))}
        </g>
      </svg>
      <div className="bd-glow g1" />
      <div className="bd-glow g2" />
      <div className="halftone sun" />
      <div className="halftone sun2" />
      <div className="specks">
        {SPECKS.map((p, i) => <i key={i} style={{ left: `${p[0]}%`, top: `${p[1]}%`, animationDelay: `${p[2]}s`, animationDuration: `${p[3]}s` }} />)}
      </div>
      <div className="grain" />
    </div>
  )
}
