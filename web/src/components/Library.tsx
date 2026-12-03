import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import { api } from '../lib/api'
import type { CatalogItem, Track } from '../lib/types'
import { fmtTime } from '../lib/waveform'
import { Artwork, KeyChip } from './Deck'
import { Spinner } from './Controls'

type Tab = 'collection' | 'audius' | 'deezer' | 'itunes'
const AUDIO_RE = /\.(mp3|wav|flac|ogg|aif|aiff|m4a|aac|mp4|alac|wma|opus|webm|caf)$/i
const SOURCES: Record<Exclude<Tab, 'collection'>, { label: string; note: string }> = {
  audius: { label: 'Audius', note: 'Full-length tracks, free to stream' },
  deezer: { label: 'Deezer', note: 'Official 30-second previews' },
  itunes: { label: 'Apple', note: 'Official 30-second previews' },
}

function EnergyBar({ v }: { v: number | null }) {
  if (v == null) return <span className="muted">—</span>
  return <span className="energy"><span style={{ width: `${Math.round(v * 100)}%` }} /></span>
}

function Collection({ filter }: { filter: string }) {
  const tracks = useStore(s => s.tracks)
  const deck = useStore(s => s.deck)
  const toast = useStore(s => s.toast)
  const refresh = useStore(s => s.refreshTracks)
  const [sort, setSort] = useState<'added' | 'bpm' | 'key' | 'title'>('added')
  const rows = useMemo(() => {
    const f = filter.toLowerCase()
    const list = tracks.filter(t => !f || `${t.title} ${t.artist ?? ''}`.toLowerCase().includes(f))
    const byKey = (t: Track) => (t.camelot ? parseInt(t.camelot) * 2 + (t.camelot.endsWith('B') ? 1 : 0) : 99)
    return [...list].sort((x, y) => sort === 'bpm' ? (x.bpm ?? 0) - (y.bpm ?? 0) : sort === 'key' ? byKey(x) - byKey(y)
      : sort === 'title' ? x.title.localeCompare(y.title) : y.created_at - x.created_at)
  }, [tracks, filter, sort])

  const remove = async (t: Track) => {
    if (!confirm(`Remove "${t.title}" from the library?`)) return
    await api.deleteTrack(t.id)
    refresh()
    toast('Removed from library')
  }

  if (!tracks.length) return <div className="empty">Your library is empty. Import a folder or search Audius to get started.</div>
  return (
    <div className="table-wrap">
      <table className="lib">
        <thead>
          <tr>
            <th style={{ width: 44 }} />
            <th onClick={() => setSort('title')} className={sort === 'title' ? 'sorted' : ''}>Track</th>
            <th onClick={() => setSort('bpm')} className={sort === 'bpm' ? 'sorted' : ''} style={{ width: 70 }}>BPM</th>
            <th onClick={() => setSort('key')} className={sort === 'key' ? 'sorted' : ''} style={{ width: 62 }}>Key</th>
            <th style={{ width: 90 }}>Energy</th>
            <th style={{ width: 62 }}>Time</th>
            <th style={{ width: 96 }}>Source</th>
            <th style={{ width: 128 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map(t => (
            <tr key={t.id} className={`${deck.a === t.id ? 'on-a' : ''} ${deck.b === t.id ? 'on-b' : ''}`}
>
              <td><Artwork src={t.artwork} seed={t.id} size={34} /></td>
              <td>
                <div className="cell-title">{t.title}</div>
                <div className="cell-sub">{t.artist ?? 'Unknown artist'}</div>
              </td>
              <td className="mono">{t.status === 'ready' ? t.bpm?.toFixed(1) : t.status === 'error' ? <span className="err" title={t.error ?? ''}>error</span> : <span className="muted"><Spinner size={10} /> {t.status}</span>}</td>
              <td><KeyChip code={t.camelot} title={t.key ?? ''} /></td>
              <td><EnergyBar v={t.energy} /></td>
              <td className="mono muted">{fmtTime(t.duration).replace(/\.\d$/, '')}</td>
              <td><span className={`src src-${t.source}`}>{t.source === 'deezer' || t.source === 'itunes' ? 'preview' : t.source}</span></td>
              <td className="row-actions">
                <button className="icon-btn" title="Remove" onClick={() => remove(t)}>×</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Catalog({ source, query }: { source: Exclude<Tab, 'collection'>; query: string }) {
  const [items, setItems] = useState<CatalogItem[] & { full_length?: boolean }[]>([])
  const [loading, setLoading] = useState(false)
  const [importing, setImporting] = useState<Record<string, boolean>>({})
  const [listening, setListening] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const refresh = useStore(s => s.refreshTracks)
  const toast = useStore(s => s.toast)

  useEffect(() => {
    if (!query.trim()) { setItems([]); return }
    let live = true
    setLoading(true)
    const id = setTimeout(() => {
      api.search(query, source).then(r => live && setItems(r)).catch(e => toast((e as Error).message, 'error')).finally(() => live && setLoading(false))
    }, 320)
    return () => { live = false; clearTimeout(id) }
  }, [query, source, toast])

  useEffect(() => () => audio.current?.pause(), [])

  const preview = (it: CatalogItem) => {
    audio.current?.pause()
    if (listening === it.id) { setListening(null); return }
    audio.current = new Audio(it.preview)
    audio.current.volume = 0.7
    audio.current.play()
    setListening(it.id)
  }

  const add = async (it: CatalogItem) => {
    setImporting(s => ({ ...s, [it.id]: true }))
    try {
      await api.importTrack(it.id, source)
      toast(`Added "${it.title}". Analysing now…`, 'success')
      refresh()
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setImporting(s => ({ ...s, [it.id]: false }))
    }
  }

  if (!query.trim()) return <div className="empty">Search {SOURCES[source].label}: {SOURCES[source].note.toLowerCase()}.</div>
  if (loading && !items.length) return <div className="empty"><Spinner /> Searching {SOURCES[source].label}…</div>
  if (!items.length) return <div className="empty">No results.</div>
  return (
    <div className="table-wrap">
      <table className="lib">
        <tbody>
          {items.map(it => (
            <tr key={it.id}>
              <td style={{ width: 44 }}><Artwork src={it.artwork} seed={it.id} size={30} /></td>
              <td><div className="cell-title">{it.title}</div><div className="cell-sub">{it.artist}{it.album ? `, ${it.album}` : ''}</div></td>
              <td className="mono muted" style={{ width: 62 }}>{fmtTime(it.duration).replace(/\.\d$/, '')}</td>
              <td style={{ width: 90 }}><span className={`src ${source === 'audius' ? 'src-audius' : 'src-deezer'}`}>{source === 'audius' ? 'full track' : '30s preview'}</span></td>
              <td className="row-actions" style={{ width: 150 }}>
                <button className="btn-ghost tiny" onClick={() => preview(it)}>{listening === it.id ? 'Stop' : 'Listen'}</button>
                <button className="btn-primary tiny" disabled={importing[it.id]} onClick={() => add(it)}>{importing[it.id] ? <Spinner size={10} /> : '+ Add'}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Library() {
  const [tab, setTab] = useState<Tab>('collection')
  const [q, setQ] = useState('')
  const [drag, setDrag] = useState(false)
  const [upload, setUpload] = useState<{ done: number; total: number } | null>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const refresh = useStore(s => s.refreshTracks)
  const toast = useStore(s => s.toast)
  const tracks = useStore(s => s.tracks)
  const busy = tracks.some(t => t.status === 'queued' || t.status === 'analyzing')

  useEffect(() => {
    const id = setInterval(refresh, busy ? 1500 : 8000)
    return () => clearInterval(id)
  }, [busy, refresh])

  const uploadFiles = async (files: File[]) => {
    const audio = files.filter(f => AUDIO_RE.test(f.name))
    if (!audio.length) { toast('No audio files found there.', 'error'); return }
    setTab('collection')
    setUpload({ done: 0, total: audio.length })
    let failed = 0
    for (let i = 0; i < audio.length; i++) {
      try { await api.upload(audio[i], audio[i].name) } catch { failed++ }
      setUpload({ done: i + 1, total: audio.length })
      if (i % 3 === 0) refresh()
    }
    setUpload(null)
    refresh()
    toast(`Imported ${audio.length - failed} track${audio.length - failed === 1 ? '' : 's'}${failed ? `, ${failed} failed` : ''}. Analysing…`, failed ? 'error' : 'success')
  }

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDrag(false)
    const files: File[] = []
    const walk = async (entry: FileSystemEntry): Promise<void> => {
      if (entry.isFile) {
        files.push(await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej)))
      } else if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader()
        for (;;) {
          const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej))
          if (!batch.length) break
          for (const b of batch) await walk(b)
        }
      }
    }
    const entries = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry()).filter(Boolean) as FileSystemEntry[]
    for (const en of entries) await walk(en)
    uploadFiles(files)
  }

  return (
    <section className={`library ${drag ? 'dragging' : ''}`}
      onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
      <div className="lib-bar">
        <div className="tabs">
          <button className={tab === 'collection' ? 'on' : ''} onClick={() => setTab('collection')}>Collection <span className="count">{tracks.length}</span></button>
          {(Object.keys(SOURCES) as Exclude<Tab, 'collection'>[]).map(s => (
            <button key={s} className={tab === s ? 'on' : ''} onClick={() => setTab(s)}>{SOURCES[s].label}</button>
          ))}
        </div>
        <div className="search">
          <svg viewBox="0 0 24 24" width="14"><path d="M10.5 3a7.5 7.5 0 015.9 12.1l4.2 4.2-1.4 1.4-4.2-4.2A7.5 7.5 0 1110.5 3zm0 2a5.5 5.5 0 100 11 5.5 5.5 0 000-11z" fill="currentColor" /></svg>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={tab === 'collection' ? 'Filter your collection' : `Search ${SOURCES[tab].label}`} />
        </div>
        <div className="lib-actions">
          {upload && <span className="upload-progress"><Spinner size={11} /> Importing {upload.done}/{upload.total}</span>}
          <button className="btn-ghost tiny" onClick={() => fileInput.current?.click()}>Add files</button>
          <button className="btn-primary tiny" onClick={() => folderInput.current?.click()}>Import folder</button>
          <input ref={folderInput} type="file" hidden multiple {...({ webkitdirectory: '', directory: '' } as object)}
            onChange={e => { uploadFiles([...(e.target.files ?? [])]); e.target.value = '' }} />
          <input ref={fileInput} type="file" hidden multiple accept="audio/*,.m4a,.flac,.aif,.aiff"
            onChange={e => { uploadFiles([...(e.target.files ?? [])]); e.target.value = '' }} />
        </div>
      </div>
      {tab === 'collection' ? <Collection filter={q} /> : <Catalog source={tab} query={q} />}
      {drag && <div className="drop-hint">Drop audio files or a whole folder to import</div>}
    </section>
  )
}
