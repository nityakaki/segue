import { useEffect, useState } from 'react'
import { navigate } from '../lib/router'
import { LEVELS, useAuth } from '../lib/auth'
import { ASSIST_INFO, DRILLS, LESSONS, PRACTICE_TECHNIQUES } from '../lib/lessons'
import { Shell } from '../components/Shell'

/** Five lessons laid out along a groove-shaped path instead of a list of boxes. */
function LessonPath({ best }: { best: Record<string, number> }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 1000, H = 230
  const pts = LESSONS.map((_, i) => {
    const x = 90 + i * ((W - 180) / (LESSONS.length - 1))
    const y = H / 2 + Math.sin(i * 1.25 + 0.4) * 62
    return { x, y }
  })
  const d = pts.reduce((acc, p, i) => {
    if (!i) return `M ${p.x} ${p.y}`
    const q = pts[i - 1], mx = (q.x + p.x) / 2
    return `${acc} C ${mx} ${q.y}, ${mx} ${p.y}, ${p.x} ${p.y}`
  }, '')
  const nextIdx = LESSONS.findIndex(l => (best[l.id] ?? 0) < 70)
  const doneUpTo = nextIdx === -1 ? LESSONS.length - 1 : nextIdx
  return (
    <div className="lpath">
      <svg viewBox={`0 0 ${W} ${H}`} className="lpath-svg">
        <path d={d} className="lp-track" />
        <path d={d} className="lp-done" style={{ strokeDasharray: 2000, strokeDashoffset: 2000 - (doneUpTo / (LESSONS.length - 1)) * 2000 * 0.92 }} />
        {pts.map((p, i) => {
          const l = LESSONS[i]
          const s = best[l.id]
          const state = s && s >= 70 ? 'pass' : i === nextIdx ? 'next' : s ? 'tried' : ''
          return (
            <g key={l.id} className={`lp-node ${state}`} transform={`translate(${p.x} ${p.y})`}
              onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => navigate(`/learn/${l.id}`)}>
              {state === 'next' && <circle r="46" className="lp-pulse" />}
              <circle r="34" className="lp-disc" />
              <circle r="34" className="lp-ring" />
              <text className="lp-num" dy="9">{state === 'pass' ? '✓' : l.n}</text>
              <text className="lp-title" y={i % 2 ? -52 : 64}>{l.title}</text>
              {s ? <text className="lp-score" y={i % 2 ? -72 : 82}>best {Math.round(s)}</text> : null}
            </g>
          )
        })}
      </svg>
      <div className="lpath-info">
        {(() => {
          const l = LESSONS[hover ?? (nextIdx === -1 ? 0 : nextIdx)]
          return (
            <>
              <span className="kicker">Lesson {l.n}<i className="sep" />{l.skill}</span>
              <b>{l.title}</b>
              <p>{l.intro}</p>
              <button className="btn primary" onClick={() => navigate(`/learn/${l.id}`)}>{(best[l.id] ?? 0) >= 70 ? 'Practice again' : 'Start lesson'}</button>
            </>
          )
        })()}
      </div>
    </div>
  )
}

export function Learn() {
  const user = useAuth(s => s.user)
  const progress = useAuth(s => s.progress)
  const refresh = useAuth(s => s.refresh)
  useEffect(() => { refresh() }, [refresh])
  const best = progress?.best_by_technique ?? {}
  const level = user?.profile?.level ?? 0
  const assist = user?.profile?.assist ?? 'guided'
  const passed = LESSONS.filter(l => (best[l.id] ?? 0) >= 70).length
  const r = 34, c = 2 * Math.PI * r

  return (
    <Shell theme="studio">
      <div className="learn">
        <header className="learn-hero">
          <div>
            <div className="kicker">Lessons</div>
            <h1>Learn to mix</h1>
            <p>Five lessons, each one a move real DJs use. Segue picks two songs that fit, shows you the move beat by beat, then grades you while you play it.</p>
          </div>
          <div className="learn-badge">
            <svg viewBox="0 0 90 90" width="96" height="96">
              <circle cx="45" cy="45" r={r} className="lb-bg" />
              <circle cx="45" cy="45" r={r} className="lb-fg" strokeDasharray={c} strokeDashoffset={c * (1 - passed / LESSONS.length)} />
              <text x="45" y="52" className="lb-text">{passed}/{LESSONS.length}</text>
            </svg>
            <div><span>LV {progress?.level ?? 1}<i className="sep" />{progress?.level_name ?? LEVELS[level].name}</span><b>{ASSIST_INFO[assist].label} mode, every run earns XP</b></div>
          </div>
        </header>

        <section className="lsec">
          <div className="lsec-head"><span className="lsec-n">01</span><h2>Lessons</h2><p>Score 70 to pass and unlock the next move.</p></div>
          <LessonPath best={best} />
        </section>

        <section className="lsec">
          <div className="lsec-head"><span className="lsec-n">02</span><h2>The syllabus</h2><p>What each lesson teaches, and how you did.</p></div>
          <ol className="syllabus">
            {LESSONS.map(l => {
              const sc = best[l.id]
              return (
                <li key={l.id} onClick={() => navigate(`/learn/${l.id}`)}>
                  <span className="sy-n num">{String(l.n).padStart(2, '0')}</span>
                  <div className="sy-main"><b>{l.title}</b><p>{l.intro}</p></div>
                  <span className="sy-skill">{l.skill}</span>
                  <span className={`sy-score num ${sc && sc >= 70 ? 'pass' : ''}`}>{sc ? Math.round(sc) : '—'}</span>
                </li>
              )
            })}
          </ol>
        </section>
      </div>
    </Shell>
  )
}


export function PracticeHub() {
  const progress = useAuth(s => s.progress)
  const refresh = useAuth(s => s.refresh)
  useEffect(() => { refresh() }, [refresh])
  const best = progress?.best_by_technique ?? {}
  return (
    <Shell theme="studio">
      <div className="learn">
        <header className="learn-hero">
          <div>
            <div className="kicker">Practice</div>
            <h1>Daily practice</h1>
            <p>Short drills train your ear and your timing. The practice room lets you repeat any transition on any two songs. Every run earns XP and moves your skill map.</p>
          </div>
          {progress && <div className="streak"><b className="num">{progress.streak}</b><span>day streak</span><em>{progress.practiced_today ? 'Practiced today' : 'Practice today to keep it going'}</em></div>}
        </header>
        <section className="lsec">
          <div className="lsec-head"><span className="lsec-n">01</span><h2>Drills</h2><p>Two-minute ear training. Do one every day.</p></div>
          <div className="pads">
            {DRILLS.map(d => (
              <button key={d.id} className={`pad pad-${d.id}`} onClick={() => navigate(`/learn/drill/${d.id}`)}>
                <span className="pad-ring"><span className="pad-core">{d.icon}</span></span>
                <b>{d.title}</b>
                <span>{d.blurb}</span>
                <em className="num">{best[`drill:${d.id}`] ? `best ${Math.round(best[`drill:${d.id}`])}` : 'not tried'}</em>
              </button>
            ))}
          </div>
        </section>

        <section className="lsec">
          <div className="lsec-head"><span className="lsec-n">02</span><h2>Practice room</h2><p>Any technique, any two songs, as many reps as you like. You do every move.</p></div>
          <div className="practice-row">
            {PRACTICE_TECHNIQUES.map(t => (
              <button key={t.id} className="prac" onClick={() => navigate(`/learn/practice-${t.id}`)}>
                <svg viewBox="0 0 120 40" className="prac-wave">{t.shape}</svg>
                <b>{t.name}</b>
                <span>{t.blurb}</span>
                <em className="num">{best[`practice-${t.id}`] ? `best ${Math.round(best[`practice-${t.id}`])}` : 'start →'}</em>
              </button>
            ))}
          </div>
        </section>

        <section className="lsec decks-cta" onClick={() => navigate('/decks')}>
          <div className="dc-jog"><span /></div>
          <div className="dc-copy">
            <span className="lsec-n">03</span>
            <h2>The real decks</h2>
            <p>The full DJ setup: two decks, a mixer, waveforms. Segue walks you through it with pop-ups that show exactly where to click, when.</p>
            <span className="btn primary">Start the guided session →</span>
          </div>
        </section>
      </div>
    </Shell>
  )
}
