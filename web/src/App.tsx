import { useEffect } from 'react'
import { navigate, usePath } from './lib/router'
import { useAuth } from './lib/auth'
import { useStore } from './store'
import { engine } from './audio/engine'
import { Landing } from './pages/Landing'
import { Auth } from './pages/Auth'
import { Quiz } from './pages/Quiz'
import { Home } from './pages/Home'
import { Learn, PracticeHub } from './pages/Learn'
import { Lesson } from './pages/Lesson'
import { Drill } from './pages/Drill'
import { Decks } from './pages/Decks'
import { Play } from './pages/Play'
import { LibraryPage, Profile } from './pages/Misc'
import { Spinner } from './components/Controls'
import { DemoTour } from './lib/demo'

const PUBLIC = ['/', '/login', '/signup']

export default function App() {
  const path = usePath()
  const { user, ready, boot } = useAuth()
  const refresh = useStore(s => s.refreshTracks)

  useEffect(() => {
    boot()
    refresh()
    const wake = () => engine().resume()
    window.addEventListener('pointerdown', wake, { once: true })
    return () => window.removeEventListener('pointerdown', wake)
  }, [boot, refresh])

  // Route guards: log in first, then the quiz, then the app.
  useEffect(() => {
    if (!ready) return
    if (!user && !PUBLIC.includes(path)) navigate('/login', true)
    else if (user && !user.profile && path !== '/welcome' && !PUBLIC.includes(path)) navigate('/welcome', true)
    else if (user && (path === '/login' || path === '/signup')) navigate(user.profile ? '/home' : '/welcome', true)
  }, [ready, user, path])

  if (!ready) return <div className="boot"><Spinner size={22} /></div>
  if (path === '/') return <Landing />
  if (path === '/login') return <Auth mode="login" />
  if (path === '/signup') return <Auth mode="signup" />
  if (!user) return null
  return <><Routed path={path} /><DemoTour /></>
}

function Routed({ path }: { path: string }) {
  if (path === '/welcome') return <Quiz />
  if (path === '/practice') return <PracticeHub />
  if (path === '/decks' || path === '/learn/decks') return <Decks />
  if (path === '/learn') return <Learn />
  if (path.startsWith('/learn/drill/')) return <Drill id={path.slice(13)} />
  if (path.startsWith('/learn/')) return <Lesson id={path.slice(7)} />
  if (path === '/play') return <Play />
  if (path === '/library') return <LibraryPage />
  if (path === '/profile') return <Profile />
  return <Home />
}
