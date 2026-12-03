import type {
  AuthResult, LeaderRow, Profile, Progress, Technique, User,
  MlCards,
  Analysis, BaselineResult, CatalogItem, GradeResult, ModelInfo, Plan, RenderResult, Stats,
  TeacherPlan, Track,
} from './types'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const TOKEN_KEY = 'segue.token'
export function authHeader(): Record<string, string> {
  try {
    const t = localStorage.getItem(TOKEN_KEY)
    return t ? { Authorization: `Bearer ${t}` } : {}
  } catch { return {} }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { ...authHeader(), ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) },
  })
  if (!res.ok) {
    let msg = res.statusText
    try { msg = (await res.json()).detail ?? msg } catch { /* not json */ }
    throw new ApiError(res.status, msg)
  }
  return res.json() as Promise<T>
}

const post = <T>(path: string, body: unknown) => req<T>(path, { method: 'POST', body: JSON.stringify(body) })

export interface CandRef { a: string; b: string; cand_id: string; technique?: string | null }

const put = <T>(path: string, body: unknown) => req<T>(path, { method: 'PUT', body: JSON.stringify(body) })

export const api = {
  signup: (name: string, email: string, password: string) => post<AuthResult>('/api/auth/signup', { name, email, password }),
  login: (email: string, password: string) => post<AuthResult>('/api/auth/login', { email, password }),
  guest: () => post<AuthResult>('/api/auth/guest', {}),
  logout: () => post<{ ok: boolean }>('/api/auth/logout', {}),
  me: () => req<User & { progress: Progress }>('/api/me'),
  saveProfile: (p: Profile) => put<User>('/api/me/profile', p),
  saveGame: (game: string, score: number, points: number) => post<Progress & { leaderboard: LeaderRow[] }>('/api/me/game', { game, score, points }),
  leaderboard: (game: string) => req<LeaderRow[]>(`/api/leaderboard/${game}`),
  saveDrill: (drill: string, score: number) => post<Progress>('/api/me/drill', { drill, score }),
  discover: (genre: string) => req<CatalogItem[]>(`/api/discover?genre=${encodeURIComponent(genre)}`),
  technique: (id: string, nBars: number) => req<Technique>(`/api/techniques/${id}?n_bars=${nBars}`),
  health: () => req<{ ok: boolean; version: string; coach: boolean; coach_model: string }>('/api/health'),
  tracks: () => req<Track[]>('/api/tracks'),
  analysis: (id: string) => req<Analysis>(`/api/tracks/${id}/analysis`),
  audioUrl: (id: string) => `/api/tracks/${id}/audio`,
  deleteTrack: (id: string) => req<{ ok: boolean }>(`/api/tracks/${id}`, { method: 'DELETE' }),
  upload: (file: File | Blob, name: string) => {
    const fd = new FormData()
    fd.append('file', file, name)
    return req<Track>('/api/tracks/upload', { method: 'POST', body: fd })
  },
  search: (q: string, source = 'audius') => req<CatalogItem[]>(`/api/catalog/search?q=${encodeURIComponent(q)}&source=${source}`),
  importTrack: (id: string, source = 'audius') => post<Track>('/api/catalog/import', { id, source }),
  ml: () => req<MlCards>('/api/ml'),
  plan: (a: string, b: string) => post<Plan>('/api/mix/plan', { a, b }),
  render: (r: CandRef) => post<RenderResult>('/api/mix/render', r),
  baseline: (a: string, b: string) => post<BaselineResult>('/api/mix/baseline', { a, b }),
  orderSet: (tracks: string[]) => post<{ order: string[]; links: { from: string; to: string; score: number; cand_id: string }[] }>('/api/mix/set', { tracks }),
  bestPair: (tracks: string[]) => post<{ a: string; b: string; cand_id: string; score: number }>('/api/mix/best-pair', { tracks }),
  suggest: (a: string, pool: string[]) => post<{ id: string; score: number; cand_id: string }[]>('/api/mix/suggest', { a, pool }),
  teacherPlan: (r: CandRef) => post<TeacherPlan>('/api/teacher/plan', r),
  grade: (r: CandRef & { perf: unknown }) => post<GradeResult>('/api/teacher/grade', r),
  rate: (r: CandRef & { stars: number }) => post<ModelInfo>('/api/ratings', r),
  model: () => req<ModelInfo>('/api/model'),
  stats: () => req<Stats>('/api/stats'),
  blind: (r: CandRef) => post<{ id: number; clips: [string, string] }>('/api/blind', r),
  blindAnswer: (id: number, choice: 1 | 2) =>
    post<{ segue_slot: number; picked_segue: boolean; stats: Stats }>(`/api/blind/${id}/answer`, { choice }),
}

/** Stream plain text from the coach endpoints, calling onText with the growing string. */
export async function streamText(path: string, body: unknown, onText: (s: string) => void, signal?: AbortSignal) {
  const res = await fetch(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...authHeader() }, signal })
  if (!res.ok || !res.body) throw new ApiError(res.status, 'Coach unavailable')
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let text = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    text += dec.decode(value, { stream: true })
    onText(text)
  }
  return text
}
