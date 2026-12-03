import { useEffect, useState } from 'react'
import { Link, navigate } from '../lib/router'
import { useAuth } from '../lib/auth'
import { api } from '../lib/api'
import type { Track } from '../lib/types'
import { Logo } from '../components/Brand'
import { Backdrop } from '../components/Backdrop'
import { Platter } from '../components/Platter'
import { KeyChip } from '../components/Deck'

/** A club-flyer style lineup built from the real songs in the crate and what Segue measured. */
function Lineup() {
  const [tracks, setTracks] = useState<Track[]>([])
  useEffect(() => {
    api.tracks().then(ts => setTracks(ts.filter(t => t.status === 'ready' && t.artist && !/unknown/i.test(t.artist)).sort((a, b) => (a.bpm ?? 0) - (b.bpm ?? 0)).slice(0, 12))).catch(() => {})
  }, [])
  if (!tracks.length) return null
  return (
    <section className="lineup">
      <div className="lineup-head">
        <h2>In the crate tonight</h2>
        <p>Tempo and key for every song in the library, measured by Segue.</p>
      </div>
      <ol className="lineup-list">
        {tracks.map((t, i) => (
          <li key={t.id} className={i % 3 === 1 ? 'alt' : i % 3 === 2 ? 'alt2' : ''}>
            <span className="lu-title">{t.title.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\[.*?\]/g, '').trim()}</span>
            <span className="lu-artist">{t.artist}</span>
            <span className="lu-bpm num">{t.bpm?.toFixed(0)}<em>BPM</em></span>
            <KeyChip code={t.camelot} />
          </li>
        ))}
      </ol>
    </section>
  )
}

export function Landing() {
  const user = useAuth(s => s.user)
  const guest = async () => { const u = await useAuth.getState().guest(); navigate(u.profile ? '/home' : '/welcome') }
  return (
    <div className="landing">
      <Backdrop />
      <header className="lnav">
        <Logo />
        <div className="lnav-cta">
          {user ? <Link to="/home" className="btn primary">Open Segue</Link> : (
            <>
              <Link to="/login" className="btn ghost">Log in</Link>
              <Link to="/signup" className="btn primary">Sign up</Link>
            </>
          )}
        </div>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <h1>Learn to DJ <span>on songs you love.</span></h1>
          <p>Segue is a DJ teacher. It finds the exact beat to blend two songs, shows you the move, then grades you while you play it.</p>
          <div className="hero-cta">
            <Link to={user ? '/home' : '/signup'} className="btn primary lg">Start learning</Link>
            {!user && <button className="textlink" onClick={guest}>Try it as a guest</button>}
            {!user && <Link to="/login" className="textlink">Log in</Link>}
          </div>
        </div>
        <Platter />
      </section>

      <Lineup />

      <section className="duo">
        <div>
          <h3>Lessons</h3>
          <p>Five moves, from your first drop to a bass swap. Graded every time.</p>
        </div>
        <div>
          <h3>Practice</h3>
          <p>Ear and timing drills, a practice room and a rhythm game. Level up as you go.</p>
        </div>
        <div>
          <h3>Real decks</h3>
          <p>The full setup, with Segue showing you where to click.</p>
        </div>
      </section>

      <footer className="lfoot">
        <Logo />
        <span>Built for the VCG capstone</span>
      </footer>
    </div>
  )
}
