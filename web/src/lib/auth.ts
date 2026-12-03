import { create } from 'zustand'
import { TOKEN_KEY, api } from './api'
import type { Profile, Progress, User } from './types'

interface AuthState {
  user: User | null
  progress: Progress | null
  ready: boolean
  levelUp: { level: number; name: string } | null
  boot: () => Promise<void>
  signup: (name: string, email: string, password: string) => Promise<User>
  login: (email: string, password: string) => Promise<User>
  guest: () => Promise<User>
  logout: () => Promise<void>
  saveProfile: (p: Profile) => Promise<void>
  refresh: () => Promise<void>
}

const store = (t: string | null) => {
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY) } catch { /* private mode */ }
}

export const useAuth = create<AuthState>((set, get) => ({
  user: null,
  progress: null,
  ready: false,
  levelUp: null,
  boot: async () => {
    try {
      const me = await api.me()
      const { progress, ...user } = me
      set({ user, progress, ready: true })
    } catch {
      set({ user: null, ready: true })
    }
  },
  signup: async (name, email, password) => {
    const r = await api.signup(name, email, password)
    store(r.token)
    set({ user: r.user, progress: null })
    return r.user
  },
  login: async (email, password) => {
    const r = await api.login(email, password)
    store(r.token)
    set({ user: r.user })
    get().refresh()
    return r.user
  },
  guest: async () => {
    const r = await api.guest()
    store(r.token)
    set({ user: r.user, progress: null })
    get().refresh()
    return r.user
  },
  logout: async () => {
    try { await api.logout() } catch { /* already gone */ }
    store(null)
    set({ user: null, progress: null })
  },
  saveProfile: async (p) => {
    const user = await api.saveProfile(p)
    set({ user })
  },
  refresh: async () => {
    try {
      const before = get().progress?.level
      const { progress, ...user } = await api.me()
      set({ user, progress })
      if (before && progress.level > before) {
        set({ levelUp: { level: progress.level, name: progress.level_name } })
        setTimeout(() => set({ levelUp: null }), 5200)
      }
    } catch { /* logged out */ }
  },
}))

export const LEVELS = [
  { name: 'First Timer', blurb: 'Never touched decks. We start with timing and one fader.' },
  { name: 'Bedroom Selector', blurb: 'You know the basics. Time to make blends sound pro.' },
  { name: 'Club Ready', blurb: 'You play out. Sharpen technique and try new transitions.' },
  { name: 'Headliner', blurb: 'You do this for real. Segue is your practice partner.' },
]

export function firstName(u: User | null) {
  return u?.name.split(' ')[0] ?? 'DJ'
}
