import { useSyncExternalStore } from 'react'

/** A tiny history-API router: enough for a handful of pages, no dependency. */
const listeners = new Set<() => void>()

export function navigate(path: string, replace = false) {
  if (path === location.pathname) return
  if (replace) history.replaceState(null, '', path)
  else history.pushState(null, '', path)
  window.scrollTo(0, 0)
  listeners.forEach(l => l())
}

window.addEventListener('popstate', () => listeners.forEach(l => l()))

export function usePath(): string {
  return useSyncExternalStore(
    cb => { listeners.add(cb); return () => listeners.delete(cb) },
    () => location.pathname,
  )
}

export function Link({ to, className, children, onClick }: { to: string; className?: string; children: React.ReactNode; onClick?: () => void }) {
  return (
    <a href={to} className={className} onClick={e => { e.preventDefault(); onClick?.(); navigate(to) }}>{children}</a>
  )
}
