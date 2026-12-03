import { useEffect } from 'react'
import { navigate } from '../lib/router'
import { LEVELS, useAuth } from '../lib/auth'
import { ASSIST_INFO, LESSONS } from '../lib/lessons'
import { Shell } from '../components/Shell'
import { Library } from '../components/Library'
import { GENRES } from './Quiz'

export function LibraryPage() {
  return (
    <Shell>
      <div className="libpage">
        <div className="pagehead">
          <div><div className="kicker">Library</div><h1>Your crate</h1></div>
          <p>Import a whole folder from your computer (any format), or search Audius for free full-length tracks. Every song is analysed for tempo, key, phrases and energy the moment it lands.</p>
        </div>
        <Library />
      </div>
    </Shell>
  )
}

export function Profile() {
  const user = useAuth(s => s.user)
  const progress = useAuth(s => s.progress)
  const logout = useAuth(s => s.logout)
  const refresh = useAuth(s => s.refresh)
  useEffect(() => { refresh() }, [refresh])
  const p = user?.profile
  const best = progress?.best_by_technique ?? {}
  return (
    <Shell>
      <div className="profile">
        <div className="pagehead">
          <div><div className="kicker">Profile</div><h1>{user?.name}</h1></div>
          <p>{user?.email}</p>
        </div>
        <div className="profile-grid">
          <div className="card">
            <div className="card-title">Your setup</div>
            <dl className="facts">
              <dt>Level</dt><dd>{LEVELS[p?.level ?? 0].name}</dd>
              <dt>Lessons</dt><dd>{ASSIST_INFO[p?.assist ?? 'guided'].label}</dd>
              <dt>Focus</dt><dd>{p?.style === 'energy' ? 'Big drops and cuts' : p?.style === 'creative' ? 'Filters and effects' : 'Smooth blends'}</dd>
              <dt>Genres</dt><dd>{(p?.genres ?? []).map(g => GENRES.find(x => x.id === g)?.label).filter(Boolean).join(', ') || '—'}</dd>
            </dl>
            <div className="row-gap">
              <button className="btn ghost" onClick={() => navigate('/welcome')}>Retake the quiz</button>
              <button className="btn ghost" onClick={async () => { await logout(); navigate('/') }}>Log out</button>
            </div>
          </div>
          <div className="card">
            <div className="card-title">Lessons</div>
            {LESSONS.map(l => (
              <div key={l.id} className="prow"><span>{l.n}. {l.title}</span><b className="num">{best[l.id] ? Math.round(best[l.id]) : '—'}</b></div>
            ))}
            <div className="prow total"><span>Practice runs</span><b className="num">{progress?.sessions ?? 0}</b></div>
          </div>
        </div>
      </div>
    </Shell>
  )
}
