import { useEffect, useState } from 'react'
import { navigate } from '../lib/router'
import { LEVELS, firstName, useAuth } from '../lib/auth'
import { ASSIST_INFO } from '../lib/lessons'
import { api } from '../lib/api'
import type { Assist, CatalogItem, Level, Profile } from '../lib/types'
import { useStore } from '../store'
import { Logo } from '../components/Brand'
import { Backdrop } from '../components/Backdrop'
import { Spinner } from '../components/Controls'
import { Artwork } from '../components/Deck'

export const GENRES: { id: string; label: string; audius: string }[] = [
  { id: 'house', label: 'House', audius: 'House' },
  { id: 'techno', label: 'Techno', audius: 'Techno' },
  { id: 'hiphop', label: 'Hip-Hop', audius: 'Hip-Hop/Rap' },
  { id: 'pop', label: 'Pop', audius: 'Pop' },
  { id: 'dnb', label: 'Drum & Bass', audius: 'Drum & Bass' },
  { id: 'deephouse', label: 'Deep House', audius: 'Deep House' },
  { id: 'edm', label: 'EDM', audius: 'Electronic' },
  { id: 'rnb', label: 'R&B', audius: 'R&B/Soul' },
  { id: 'latin', label: 'Latin', audius: 'Latin' },
  { id: 'trap', label: 'Trap', audius: 'Trap' },
  { id: 'dubstep', label: 'Dubstep', audius: 'Dubstep' },
  { id: 'lofi', label: 'Lo-fi', audius: 'Lo-Fi' },
]

interface Q<T> { key: keyof Profile; title: string; sub: string; multi?: boolean; options: { value: T; label: string; desc?: string }[] }

const QUESTIONS: Q<string | number>[] = [
  { key: 'level', title: 'Have you DJ’d before?', sub: 'Be honest. It only changes where you start.', options: [
    { value: 0, label: 'Never touched decks', desc: 'Total beginner, and that’s great.' },
    { value: 1, label: 'Played around a bit', desc: 'Apps, a controller, a few house parties.' },
    { value: 2, label: 'I play out sometimes', desc: 'Parties, bars, the odd club night.' },
    { value: 3, label: 'I’m a working DJ', desc: 'Regular gigs. I want a sparring partner.' },
  ] },
  { key: 'goals', title: 'What do you want from Segue?', sub: 'Pick as many as you like.', multi: true, options: [
    { value: 'learn', label: 'Learn to mix' }, { value: 'party', label: 'DJ my friends’ parties' },
    { value: 'practice', label: 'Practice transitions' }, { value: 'discover', label: 'Discover music that fits' },
  ] },
  { key: 'genres', title: 'What do you listen to?', sub: 'We’ll fill your first crate with it.', multi: true,
    options: GENRES.map(g => ({ value: g.id, label: g.label })) },
  { key: 'style', title: 'What do you want to master first?', sub: 'We’ll point your first practice sessions there.', options: [
    { value: 'smooth', label: 'Smooth blends', desc: 'Songs that melt into each other.' },
    { value: 'energy', label: 'Big drops', desc: 'Hard cuts that hit on the one.' },
    { value: 'creative', label: 'Effects', desc: 'Echoes, filters, a bit of flair.' },
  ] },
  { key: 'assist', title: 'How do you want to learn?', sub: 'You can change this any time.', options: (['guided', 'coached', 'test'] as Assist[]).map(a => ({ value: a, label: ASSIST_INFO[a].label, desc: ASSIST_INFO[a].text })) },
]

function Crate({ genres }: { genres: string[] }) {
  const [items, setItems] = useState<CatalogItem[] | null>(null)
  const [added, setAdded] = useState<Record<string, boolean>>({})
  const refresh = useStore(s => s.refreshTracks)
  useEffect(() => {
    const gs = GENRES.filter(g => genres.includes(g.id)).slice(0, 3)
    Promise.all((gs.length ? gs : [GENRES[0]]).map(g => api.discover(g.audius).catch(() => [])))
      .then(lists => {
        const merged: CatalogItem[] = []
        for (let i = 0; merged.length < 6 && i < 6; i++) for (const l of lists) if (l[i] && merged.length < 6) merged.push(l[i])
        setItems(merged)
      })
  }, [genres])
  const add = async (it: CatalogItem) => {
    setAdded(a => ({ ...a, [it.id]: true }))
    try { await api.importTrack(it.id, 'audius'); refresh() } catch { setAdded(a => ({ ...a, [it.id]: false })) }
  }
  const addAll = () => items?.forEach(it => !added[it.id] && add(it))
  if (!items) return <div className="crate-loading"><Spinner /> Digging through this week’s trending tracks…</div>
  if (!items.length) return null
  return (
    <div className="crate">
      <div className="crate-head"><b>Your starter crate</b><span>Trending this week on Audius, full-length and free to mix</span><button className="btn sm" onClick={addAll}>Add all</button></div>
      <div className="crate-grid">
        {items.map(it => (
          <div className="crate-item" key={it.id}>
            <Artwork src={it.artwork} seed={it.id} size={48} />
            <div><b>{it.title}</b><span>{it.artist}</span></div>
            <button className={`btn sm ${added[it.id] ? 'done' : ''}`} disabled={added[it.id]} onClick={() => add(it)}>{added[it.id] ? 'Added' : 'Add'}</button>
          </div>
        ))}
      </div>
    </div>
  )
}

export function Quiz() {
  const user = useAuth(s => s.user)
  const saveProfile = useAuth(s => s.saveProfile)
  const [i, setI] = useState(0)
  const [ans, setAns] = useState<Partial<Profile>>(user?.profile ?? { goals: [], genres: [] })
  const [done, setDone] = useState(false)
  const q = QUESTIONS[i]

  const value = ans[q?.key]
  const has = q ? (q.multi ? ((value as string[]) ?? []).length > 0 : value !== undefined) : true
  const toggle = (v: string | number) => {
    if (q.multi) {
      setAns(prev => {
        const cur = (prev[q.key] as string[]) ?? []
        return { ...prev, [q.key]: cur.includes(v as string) ? cur.filter(x => x !== v) : [...cur, v] }
      })
    } else {
      setAns(prev => ({ ...prev, [q.key]: v }))
      setTimeout(() => setI(n => Math.min(n + 1, QUESTIONS.length)), 220)
    }
  }

  const finish = async () => {
    await saveProfile({ level: (ans.level ?? 0) as Level, goals: ans.goals ?? [], genres: ans.genres ?? [], style: ans.style ?? 'smooth',
      assist: ans.assist ?? 'guided', completed_at: Date.now() / 1000 })
    setDone(true)
  }
  useEffect(() => { if (i === QUESTIONS.length && !done) finish() }, [i]) // eslint-disable-line react-hooks/exhaustive-deps

  if (done || i >= QUESTIONS.length) {
    const lv = LEVELS[ans.level ?? 0]
    return (
      <div className="quiz">
        <Backdrop />
        <div className="quiz-top"><Logo to="/home" /></div>
        <div className="quiz-result">
          <div className="qr-kicker">Your Segue profile</div>
          <h1>{firstName(user)}, you’re a<br /><span>{lv.name}</span></h1>
          <p>{lv.blurb}</p>
          <div className="qr-chips">
            <span>{ASSIST_INFO[ans.assist ?? 'guided'].label} lessons</span>
            <span>Focus: {ans.style === 'energy' ? 'big drops and cuts' : ans.style === 'creative' ? 'filters and effects' : 'smooth blends'}</span>
            {(ans.genres ?? []).slice(0, 3).map(g => <span key={g}>{GENRES.find(x => x.id === g)?.label}</span>)}
          </div>
          <Crate genres={ans.genres ?? []} />
          <div className="qr-cta">
            <button className="btn primary lg" onClick={() => navigate('/home')}>Go to my dashboard</button>
            <button className="btn ghost lg" onClick={() => navigate('/learn')}>Start lesson 1</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="quiz">
      <div className="quiz-top">
        <Logo to="/home" />
        <div className="quiz-progress">{QUESTIONS.map((_, k) => <span key={k} className={k < i ? 'done' : k === i ? 'on' : ''} />)}</div>
        <span className="quiz-count num">{i + 1}/{QUESTIONS.length}</span>
      </div>
      <div className="quiz-body" key={i}>
        <h1>{q.title}</h1>
        <p>{q.sub}</p>
        <div className={`quiz-options ${q.options.length > 6 ? 'grid' : ''}`}>
          {q.options.map(o => {
            const on = q.multi ? ((value as string[]) ?? []).includes(o.value as string) : value === o.value
            return (
              <button key={String(o.value)} className={`qopt ${on ? 'on' : ''}`} onClick={() => toggle(o.value)}>
                <b>{o.label}</b>{o.desc && <span>{o.desc}</span>}
              </button>
            )
          })}
        </div>
        <div className="quiz-nav">
          <button className="btn ghost" disabled={i === 0} onClick={() => setI(i - 1)}>Back</button>
          {q.multi && <button className="btn primary" disabled={!has} onClick={() => setI(i + 1)}>Continue</button>}
        </div>
      </div>
    </div>
  )
}
