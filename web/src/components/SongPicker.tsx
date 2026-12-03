import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../store'
import { api } from '../lib/api'
import type { CatalogItem, Track } from '../lib/types'
import { fmtTime } from '../lib/waveform'
import { keyCompat, tempoGap } from '../lib/harmony'
import { Artwork, KeyChip } from './Deck'
import { Spinner } from './Controls'

interface Props {
  title: string
  multi?: boolean
  exclude?: string[]
  /** Rank the library by how well each song follows this one. */
  after?: string | null
  onPick: (ids: string[]) => void
  onClose: () => void
  initialQuery?: string
  initialTab?: 'library' | 'audius' | 'deezer'
}

function fit(a: Track | undefined, t: Track) {
  if (!a || !a.camelot || !t.camelot) return null
  const k = keyCompat(a.camelot, t.camelot)
  const g = Math.abs(tempoGap(a.bpm, t.bpm) ?? 99)
  return { score: k.score * 0.6 + Math.max(0, 1 - g / 8) * 0.4, label: k.label, gap: g }
}

/** One place to choose songs: your library, or search Audius / Deezer and add in one click. */
export function SongPicker({ title, multi, exclude = [], after, onPick, onClose, initialQuery = '', initialTab = 'library' }: Props) {
  const tracks = useStore(s => s.tracks)
  const refresh = useStore(s => s.refreshTracks)
  const [tab, setTab] = useState<'library' | 'audius' | 'deezer'>(initialTab)
  const [q, setQ] = useState(initialQuery)
  const [picked, setPicked] = useState<string[]>([])
  const [results, setResults] = useState<CatalogItem[]>([])
  const [searching, setSearching] = useState(false)
  const [adding, setAdding] = useState<Record<string, string>>({})
  const anchor = tracks.find(t => t.id === after)

  useEffect(() => {
    const busy = tracks.some(t => t.status === 'queued' || t.status === 'analyzing')
    const id = setInterval(refresh, busy ? 1500 : 6000)
    return () => clearInterval(id)
  }, [tracks, refresh])

  useEffect(() => {
    if (tab === 'library' || !q.trim()) { setResults([]); return }
    let live = true
    setSearching(true)
    const id = setTimeout(() => api.search(q, tab).then(r => live && setResults(r)).finally(() => live && setSearching(false)), 300)
    return () => { live = false; clearTimeout(id) }
  }, [q, tab])

  const list = useMemo(() => {
    const f = q.toLowerCase()
    const rows = tracks.filter(t => !exclude.includes(t.id) && (!f || `${t.title} ${t.artist ?? ''}`.toLowerCase().includes(f)))
    if (!anchor) return rows
    return [...rows].sort((x, y) => (fit(anchor, y)?.score ?? -1) - (fit(anchor, x)?.score ?? -1))
  }, [tracks, q, exclude, anchor])

  const choose = (t: Track) => {
    if (t.status !== 'ready') return
    if (!multi) { onPick([t.id]); return }
    setPicked(p => (p.includes(t.id) ? p.filter(x => x !== t.id) : [...p, t.id]))
  }

  const add = async (it: CatalogItem) => {
    setAdding(a => ({ ...a, [it.id]: 'adding' }))
    try {
      const t = await api.importTrack(it.id, tab)
      await refresh()
      setAdding(a => ({ ...a, [it.id]: t.id }))
      if (multi) setPicked(p => [...p, t.id])
    } catch (e) {
      useStore.getState().toast((e as Error).message, 'error')
      setAdding(a => { const n = { ...a }; delete n[it.id]; return n })
    }
  }

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal picker" onClick={e => e.stopPropagation()}>
        <div className="picker-head">
          <h3>{title}</h3>
          <button className="x" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="picker-bar">
          <div className="seg">
            <button className={tab === 'library' ? 'on' : ''} onClick={() => setTab('library')}>Your library</button>
            <button className={tab === 'audius' ? 'on' : ''} onClick={() => setTab('audius')}>Audius full songs</button>
            <button className={tab === 'deezer' ? 'on' : ''} onClick={() => setTab('deezer')}>Deezer previews</button>
          </div>
          <input className="input" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={tab === 'library' ? 'Filter your songs' : 'Search artists or songs'} />
        </div>
        <div className="picker-list">
          {tab === 'library' ? (
            list.length ? list.map(t => {
              const f = fit(anchor, t)
              const on = picked.includes(t.id)
              return (
                <button key={t.id} className={`pick-row ${on ? 'on' : ''}`} disabled={t.status !== 'ready'} onClick={() => choose(t)}>
                  <Artwork src={t.artwork} seed={t.id} size={36} />
                  <span className="pr-main"><b>{t.title}</b><span>{t.artist ?? 'Unknown artist'}</span></span>
                  <span className="pr-meta num">{t.status === 'ready' ? t.bpm?.toFixed(0) : <><Spinner size={10} /> analysing</>}</span>
                  <KeyChip code={t.camelot} />
                  {f ? <span className={`fit ${f.score > 0.75 ? 'good' : f.score > 0.5 ? 'ok' : 'bad'}`}>{f.label}</span> : <span className="fit none" />}
                  {multi && <span className={`tick ${on ? 'on' : ''}`}>{on ? '✓' : '+'}</span>}
                </button>
              )
            }) : <div className="empty">No songs yet. Search Audius or Deezer above to add some.</div>
          ) : searching && !results.length ? <div className="empty"><Spinner /> Searching…</div> : !q.trim() ? (
            <div className="empty">{tab === 'audius' ? 'Full-length tracks from independent artists, free to mix.' : 'Official 30-second previews of almost any song.'}</div>
          ) : results.map(it => {
            const st = adding[it.id]
            const addedTrack = st && st !== 'adding' ? tracks.find(t => t.id === st) : undefined
            return (
              <div key={it.id} className="pick-row static">
                <Artwork src={it.artwork} seed={it.id} size={36} />
                <span className="pr-main"><b>{it.title}</b><span>{it.artist}</span></span>
                <span className="pr-meta num">{fmtTime(it.duration).replace(/\.\d$/, '')}</span>
                {!st ? <button className="btn sm" onClick={() => add(it)}>Add</button>
                  : st === 'adding' ? <span className="pr-meta"><Spinner size={10} /> adding</span>
                  : addedTrack && addedTrack.status === 'ready'
                    ? (multi ? <span className="pr-meta ok">In your list ✓</span> : <button className="btn sm primary" onClick={() => onPick([addedTrack.id])}>Use it</button>)
                    : <span className="pr-meta"><Spinner size={10} /> analysing</span>}
              </div>
            )
          })}
        </div>
        {multi && (
          <div className="picker-foot">
            <span>{picked.length} selected</span>
            <button className="btn primary" disabled={!picked.length} onClick={() => onPick(picked.filter(id => tracks.find(t => t.id === id)?.status === 'ready'))}>Add to queue</button>
          </div>
        )}
      </div>
    </div>
  )
}
