import { useEffect, useState } from 'react'
import { streamText } from '../lib/api'

/** A quiet line of commentary from the AI coach, streamed in as it's written. */
export function Coach({ path, body, deps }: { path: string; body: unknown; deps: unknown[] }) {
  const [text, setText] = useState('')
  const [state, setState] = useState<'loading' | 'done' | 'error'>('loading')
  useEffect(() => {
    const ctl = new AbortController()
    setText('')
    setState('loading')
    streamText(path, body, setText, ctl.signal).then(() => setState('done')).catch(() => !ctl.signal.aborted && setState('error'))
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  if (state === 'error') return null
  return (
    <div className="coach">
      <svg viewBox="0 0 24 24" width="14" height="14" className="coach-icon"><path d="M12 2l1.8 5.4L19 9l-5.2 1.6L12 16l-1.8-5.4L5 9l5.2-1.6zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9zM5 15l.7 1.8 1.8.7-1.8.7L5 20l-.7-1.8-1.8-.7 1.8-.7z" fill="currentColor" /></svg>
      <p>{text || <span className="shimmer">Listening to the tracks…</span>}{state === 'loading' && text && <span className="caret" />}</p>
    </div>
  )
}
