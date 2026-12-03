import { useEffect } from 'react'
import { Link, navigate, usePath } from '../lib/router'
import { firstName, useAuth } from '../lib/auth'
import { useStore } from '../store'
import { Logo } from './Brand'
import { Backdrop } from './Backdrop'
import { DemoToggle } from '../lib/demo'

const NAV = [
  { to: '/home', label: 'Home' },
  { to: '/learn', label: 'Lessons' },
  { to: '/practice', label: 'Practice' },
  { to: '/decks', label: 'Decks' },
  { to: '/play', label: 'Play' },
  { to: '/library', label: 'Library' },
]

/** Which top-level section a path belongs to (drills and the practice room live under /learn but belong to Practice). */
function section(path: string): string {
  if (path.startsWith('/learn/drill') || path.startsWith('/learn/practice-')) return '/practice'
  if (path.startsWith('/learn/decks')) return '/decks'
  return NAV.find(n => path.startsWith(n.to))?.to ?? ''
}

function Toasts() {
  const toasts = useStore(s => s.toasts)
  return <div className="toasts">{toasts.map(t => <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>)}</div>
}

/** Level + XP readout in the top bar: a hardware-style LED meter that fills as you practice. */
function XpMeter() {
  const p = useAuth(s => s.progress)
  const refresh = useAuth(s => s.refresh)
  useEffect(() => { if (!p) refresh() }, [p, refresh])
  if (!p) return null
  const span = (p.next_at ?? p.xp) - p.level_at
  const pct = p.next_at ? Math.min(1, (p.xp - p.level_at) / Math.max(1, span)) : 1
  const leds = 12
  return (
    <button className="xpmeter" onClick={() => navigate('/profile')} title={p.next_at ? `${p.next_at - p.xp} XP to ${p.next_name}` : 'Max level'}>
      <span className="xp-lv"><em>LV</em><b className="num">{p.level}</b></span>
      <span className="xp-body">
        <span className="xp-name">{p.level_name}</span>
        <span className="xp-leds">{Array.from({ length: leds }, (_, i) => <i key={i} className={i < Math.round(pct * leds) ? 'on' : ''} />)}</span>
      </span>
      <span className="xp-num num">{p.xp} XP</span>
    </button>
  )
}

function LevelUp() {
  const lu = useAuth(s => s.levelUp)
  if (!lu) return null
  return (
    <div className="levelup">
      <div className="lu-dots" />
      <span className="lu-kicker">Level up</span>
      <b className="num">LV {lu.level}</b>
      <span className="lu-name">{lu.name}</span>
    </div>
  )
}

export function Shell({ children, theme = 'booth' }: { children: React.ReactNode; theme?: 'booth' | 'studio' | 'game' }) {
  const path = usePath()
  const user = useAuth(s => s.user)
  return (
    <div className={`shell theme-${theme}`}>
      <Backdrop intensity={0.5} />
      <header className="appbar">
        <Logo to="/home" />
        <nav className="appnav">
          {NAV.map(n => (
            <Link key={n.to} to={n.to} className={section(path) === n.to ? 'on' : ''}>{n.label}</Link>
          ))}
        </nav>
        <DemoToggle />
        <XpMeter />
        <button className="avatar" onClick={() => navigate('/profile')} title="Your profile">
          <span>{firstName(user).slice(0, 1).toUpperCase()}</span>
        </button>
      </header>
      <main className="page">{children}</main>
      <LevelUp />
      <Toasts />
    </div>
  )
}
