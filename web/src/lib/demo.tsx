import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { navigate, usePath } from './router'

/** Demo mode: a presenter's walkthrough of Segue, one popup per feature, across pages. */

interface Stop {
  path: string
  /** CSS selector to spotlight; null centres the popup with no spotlight. */
  target: string | null
  kicker: string
  title: string
  text: string
}

export const STOPS: Stop[] = [
  { path: '/home', target: null, kicker: 'Demo', title: 'This is Segue',
    text: 'A DJ teacher. It listens to two songs, finds the exact beat to blend them, shows you the move, then grades you while you play it.' },
  { path: '/home', target: '.appnav', kicker: 'Getting around', title: 'Five places to learn',
    text: 'Lessons teach the moves. Practice drills the skills. Decks is the full setup. Play is a timing game. Library holds your music.' },
  { path: '/home', target: '.dash-next', kicker: 'Home', title: 'Your next move',
    text: 'Home always points you at the next lesson, and at the skill you are weakest in right now.' },
  { path: '/home', target: '.skillmap', kicker: 'Home', title: 'Skill map',
    text: 'Every graded mix feeds these bars: timing, beatmatching, EQ, filters, phrasing and clean exits.' },
  { path: '/home', target: '.xpmeter', kicker: 'Progress', title: 'Level up by playing',
    text: 'Lessons, drills and games earn XP. You start as a Bedroom DJ and work your way up.' },
  { path: '/learn', target: '.lpath', kicker: 'Lessons', title: 'One move per lesson',
    text: 'Five lessons, from dropping a song on the one to a full filter sweep. Each unlocks as you go.' },
  { path: '/learn/first-blend', target: '.slots', kicker: 'Inside a lesson', title: 'Segue picks the songs',
    text: 'It analyses beats, keys and phrases, then suggests two songs that fit and the exact bar to mix on.' },
  { path: '/learn/first-blend', target: '.lactions', kicker: 'Inside a lesson', title: 'Count in, play, get graded',
    text: 'Segue counts you in to the beat, glowing markers show where each control should be, and you get a score out of 100 at the end.' },
  { path: '/practice', target: '.pads', kicker: 'Practice', title: 'Two-minute drills',
    text: 'Find the one, hear phrase changes, beatmatch by ear and match keys. Small skills, practised daily.' },
  { path: '/decks', target: '.pro-console', kicker: 'Real decks', title: 'The full setup',
    text: 'Two decks and a mixer with EQ, filters, loops, hot cues and pitch, just like club gear.' },
  { path: '/decks', target: '[data-tour="waveforms"]', kicker: 'Real decks', title: 'Read the waveforms',
    text: 'Beats and phrases are marked on both songs, with MIX OUT and MIX IN showing where the transition goes.' },
  { path: '/decks', target: '[data-tour="track-pick"]', kicker: 'Real decks', title: 'Any song you love',
    text: 'Search for a song and add it to a deck. Segue analyses it in seconds and sorts the list by what blends best.' },
  { path: '/play', target: '.play-hero', kicker: 'Play', title: 'Drop Zone',
    text: 'A rhythm game on real songs. Hit kicks, snares and drops on the beat to train your timing.' },
  { path: '/library', target: '.libpage', kicker: 'Library', title: 'Your crate',
    text: 'Every song you add lives here with its tempo, key and phrases already worked out.' },
  { path: '/home', target: null, kicker: 'Demo', title: 'Now let’s mix',
    text: 'That is the tour. Next, a real lesson, live.' },
]

const KEY = 'segue-demo'

interface DemoState {
  on: boolean
  i: number
  start: () => void
  stop: () => void
  go: (i: number) => void
}

const saved = (() => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') } catch { return null } })()

export const useDemo = create<DemoState>((set) => ({
  on: !!saved?.on,
  i: saved?.i ?? 0,
  start: () => set({ on: true, i: 0 }),
  stop: () => set({ on: false, i: 0 }),
  go: (i) => set({ i: Math.max(0, Math.min(STOPS.length - 1, i)) }),
}))
useDemo.subscribe(s => sessionStorage.setItem(KEY, JSON.stringify({ on: s.on, i: s.i })))

/** The appbar switch for entering and leaving demo mode. */
export function DemoToggle() {
  const on = useDemo(s => s.on)
  const start = useDemo(s => s.start)
  const stop = useDemo(s => s.stop)
  return (
    <button className={`demo-toggle ${on ? 'on' : ''}`} onClick={on ? stop : start} title={on ? 'Leave demo mode (Esc)' : 'Start the guided demo'}>
      {on ? <><i />Exit demo</> : 'Demo'}
    </button>
  )
}

export function DemoTour() {
  const { on, i, go, stop } = useDemo()
  const path = usePath()
  const stop_ = STOPS[i]
  const [rect, setRect] = useState<DOMRect | null>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const [popH, setPopH] = useState(240)
  useLayoutEffect(() => { if (popRef.current) setPopH(popRef.current.offsetHeight) })

  // Take the audience to the page this stop is on.
  useEffect(() => {
    if (on && stop_ && path !== stop_.path) navigate(stop_.path)
  }, [on, i]) // eslint-disable-line react-hooks/exhaustive-deps

  // Arrow keys step through; Escape leaves. Captured first so pages don't also react.
  useEffect(() => {
    if (!on) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); e.stopImmediatePropagation(); if (i === STOPS.length - 1) stop(); else go(i + 1) }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); e.stopImmediatePropagation(); go(i - 1) }
      else if (e.key === 'Escape') { e.stopImmediatePropagation(); stop() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [on, i, go, stop])

  // Follow the highlighted element as the page lays out.
  useLayoutEffect(() => {
    if (!on) return
    let scrolled = false
    const upd = () => {
      const el = stop_?.target ? document.querySelector(stop_.target) : null
      if (el && !scrolled) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); scrolled = true }
      setRect(el ? el.getBoundingClientRect() : null)
    }
    setRect(null)
    const t = setTimeout(upd, 60)
    const id = setInterval(upd, 150)
    window.addEventListener('resize', upd)
    return () => { clearTimeout(t); clearInterval(id); window.removeEventListener('resize', upd) }
  }, [on, i, path]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!on || !stop_) return null
  const waiting = !!stop_.target && !rect
  const pad = 12, W = 400, gap = 18, m = 16
  const vw = window.innerWidth, vh = window.innerHeight
  let bx = vw / 2 - W / 2, by = vh / 2 - popH / 2
  let side: 'below' | 'above' | 'center' = 'center'
  if (rect) {
    const cx = Math.min(vw - W - m, Math.max(m, rect.left + rect.width / 2 - W / 2))
    if (vh - rect.bottom - pad >= popH + gap + m) { by = rect.bottom + pad + gap; bx = cx; side = 'below' }
    else if (rect.top - pad >= popH + gap + m) { by = rect.top - pad - gap - popH; bx = cx; side = 'above' }
    else if (vw - rect.right - pad >= W + gap + m) { bx = rect.right + pad + gap; by = rect.top + rect.height / 2 - popH / 2 }
    else if (rect.left - pad >= W + gap + m) { bx = rect.left - pad - gap - W; by = rect.top + rect.height / 2 - popH / 2 }
    else { bx = vw - W - m * 2; by = vh - popH - m * 2 }
  }
  by = Math.min(vh - popH - m, Math.max(m, by))
  const last = i === STOPS.length - 1

  return (
    <div className="demo">
      {rect ? (
        <div className="demo-spot" style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
      ) : <div className="demo-dim" />}
      {!waiting && (
        <div key={i} ref={popRef} className={`demo-pop ${side}`} style={{ left: bx, top: by, width: W }}>
          <div className="dp-top">
            <span className="dp-kicker">{stop_.kicker}</span>
            <span className="dp-count num">{String(i + 1).padStart(2, '0')} / {String(STOPS.length).padStart(2, '0')}</span>
          </div>
          <b className="dp-title">{stop_.title}</b>
          <p className="dp-text">{stop_.text}</p>
          <div className="dp-bar"><i style={{ width: `${((i + 1) / STOPS.length) * 100}%` }} /></div>
          <div className="dp-actions">
            <button className="dp-back" onClick={() => go(i - 1)} disabled={i === 0}>Back</button>
            <button className="btn primary sm" onClick={() => (last ? stop() : go(i + 1))}>{last ? 'Start mixing' : 'Next'}</button>
            <button className="dp-exit" onClick={stop}>Exit demo</button>
          </div>
        </div>
      )}
    </div>
  )
}
