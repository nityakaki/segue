import { useEffect } from 'react'
import { Link, navigate } from '../lib/router'
import { firstName, useAuth } from '../lib/auth'
import { DRILLS, LESSONS, PRACTICE_TECHNIQUES } from '../lib/lessons'
import { Shell } from '../components/Shell'

/** Where each skill on the map is trained, so the dashboard can send you there. */
const SKILL_HOME: Record<string, { to: string; what: string }> = {
  'Timing': { to: '/learn/drill/beat-tap', what: 'Find the one drill' },
  'Phrasing': { to: '/learn/drill/phrase', what: 'Phrase radar drill' },
  'Beatmatching': { to: '/learn/drill/beatmatch', what: 'Beatmatch drill' },
  'Fader control': { to: '/learn/first-blend', what: 'Lesson 3: Your first blend' },
  'EQ': { to: '/learn/bass-swap', what: 'Lesson 4: The bass swap' },
  'Effects': { to: '/learn/filter-sweep', what: 'Lesson 5: Filter sweep' },
  'Harmonic mixing': { to: '/learn/drill/keys', what: 'Key match drill' },
}

function activityName(id: string): string {
  if (id.startsWith('drill:')) return DRILLS.find(d => d.id === id.slice(6))?.title ?? 'Drill'
  if (id.startsWith('game:')) return 'Drop Zone'
  if (id.startsWith('practice-')) return `Practice room: ${PRACTICE_TECHNIQUES.find(t => t.id === id.slice(9))?.name ?? ''}`
  const l = LESSONS.find(x => x.id === id)
  return l ? `Lesson ${l.n}: ${l.title}` : id
}

function greeting() {
  const h = new Date().getHours()
  return h < 5 ? 'Late night' : h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening'
}

export function Home() {
  const user = useAuth(s => s.user)
  const p = useAuth(s => s.progress)
  const refresh = useAuth(s => s.refresh)
  useEffect(() => { refresh() }, [refresh])
  const best = p?.best_by_technique ?? {}
  const passed = LESSONS.filter(l => (best[l.id] ?? 0) >= 70).length
  const next = LESSONS.find(l => (best[l.id] ?? 0) < 70)
  const focus = p?.weakest ? SKILL_HOME[p.weakest] : SKILL_HOME['Timing']
  const recent = [...(p?.recent ?? [])].reverse().slice(0, 6)

  return (
    <Shell theme="studio">
      <div className="home">
        <header className="dash-head">
          <div>
            <div className="kicker">{greeting()}, {firstName(user)}</div>
            <h1>{p?.practiced_today ? 'Nice work today.' : 'Time to practice.'}</h1>
          </div>
          <div className="dash-stats">
            <div><b className="num">{p?.level ?? 1}</b><span>level</span><em>{p?.level_name ?? 'Bedroom DJ'}</em></div>
            <div><b className="num">{p?.streak ?? 0}</b><span>day streak</span><em>{p?.practiced_today ? 'kept today' : 'practice to extend'}</em></div>
            <div><b className="num">{passed}/{LESSONS.length}</b><span>lessons</span><em>passed</em></div>
            <div><b className="num">{p?.sessions ?? 0}</b><span>sessions</span><em>all time</em></div>
          </div>
        </header>

        <section className="dash-next">
          <div className="dn-main">
            <span className="dn-label">{next ? 'Up next' : 'All lessons passed'}</span>
            {next ? (
              <>
                <h2><span className="num">{String(next.n).padStart(2, '0')}</span>{next.title}</h2>
                <p>{next.intro}</p>
                <button className="btn primary lg" onClick={() => navigate(`/learn/${next.id}`)}>Start lesson {next.n}</button>
              </>
            ) : (
              <>
                <h2>The real decks</h2>
                <p>You know every move. Put them together on the full setup, with Segue guiding each click.</p>
                <button className="btn primary lg" onClick={() => navigate('/decks')}>Open the decks</button>
              </>
            )}
          </div>
          <div className="dn-side">
            <span className="dn-label">Your weakest skill{p?.weakest ? `: ${p.weakest}` : ''}</span>
            <h3>{focus.what}</h3>
            <p>Ten minutes here moves your skill map the most.</p>
            <button className="btn ghost" onClick={() => navigate(focus.to)}>Practice it</button>
          </div>
        </section>

        <section className="dash-grid">
          <div>
            <h2 className="dash-h">Skill map</h2>
            <ul className="skillmap">
              {Object.entries(p?.skills ?? {}).map(([name, s]) => (
                <li key={name} onClick={() => navigate(SKILL_HOME[name]?.to ?? '/learn')}>
                  <span className="sk-name">{name}</span>
                  <span className="sk-bar">{Array.from({ length: 20 }, (_, i) => <i key={i} className={i < Math.round(s.mastery / 5) ? 'on' : ''} />)}</span>
                  <span className="sk-val num">{Math.round(s.mastery)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h2 className="dash-h">Recent sessions</h2>
            {recent.length ? (
              <ul className="recent">
                {recent.map((r, i) => (
                  <li key={i}>
                    <span>{activityName(r.technique)}</span>
                    <em>{new Date(r.created_at * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</em>
                    <b className={`num ${r.score >= 70 ? 'pass' : ''}`}>{Math.round(r.score)}</b>
                  </li>
                ))}
              </ul>
            ) : <p className="muted">Nothing yet. Start lesson 1 or a two-minute drill, and your sessions show up here.</p>}
            <div className="dash-links">
              <Link to="/practice">All drills</Link>
              <Link to="/decks">Real decks</Link>
              <Link to="/play">Drop Zone</Link>
            </div>
          </div>
        </section>
      </div>
    </Shell>
  )
}
