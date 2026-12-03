import { create } from 'zustand'
import { api } from './lib/api'
import type { Analysis, Control, Plan, RenderResult, Track } from './lib/types'
import { defaultControls, engine } from './audio/engine'
import type { ChannelControls, DeckId } from './audio/engine'

export type Mode = 'auto' | 'teacher' | 'lab'

export interface Toast { id: number; text: string; tone: 'info' | 'error' | 'success' }

/** What the waveforms follow: the two live decks, or a rendered Auto DJ mix. */
export type Transport =
  | { kind: 'decks' }
  | { kind: 'mix'; render: RenderResult; variant: 'segue' | 'baseline' }

interface State {
  mode: Mode
  tracks: Track[]
  analyses: Record<string, Analysis>
  deck: Record<DeckId, string | null>
  deckLoading: Record<DeckId, boolean>
  controls: Record<DeckId, ChannelControls>
  xfader: number
  quantize: boolean
  transport: Transport
  plan: Plan | null
  planLoading: boolean
  selectedCand: string | null
  technique: string | null
  ghost: Partial<Record<Control, number>> | null
  coachOn: boolean
  toasts: Toast[]
  locked: boolean   // automation is driving the mixer (Auto DJ playback)
  bPlayOverride: (() => void) | null   // Teacher mode routes deck B's play button through quantize
  setBPlayOverride: (f: (() => void) | null) => void

  setMode: (m: Mode) => void
  refreshTracks: () => Promise<void>
  getAnalysis: (id: string) => Promise<Analysis>
  loadDeck: (d: DeckId, id: string) => Promise<void>
  setControl: (d: DeckId, k: keyof ChannelControls, v: number) => void
  setControls: (a: Partial<ChannelControls>, b: Partial<ChannelControls>) => void
  resetMixer: () => void
  setXfader: (v: number) => void
  setTransport: (t: Transport) => void
  fetchPlan: () => Promise<void>
  selectCand: (id: string | null) => void
  setTechnique: (t: string | null) => void
  setGhost: (g: State['ghost']) => void
  setLocked: (l: boolean) => void
  setQuantize: (q: boolean) => void
  toast: (text: string, tone?: Toast['tone']) => void
}

let toastId = 0

export const useStore = create<State>((set, get) => ({
  mode: 'auto',
  tracks: [],
  analyses: {},
  deck: { a: null, b: null },
  deckLoading: { a: false, b: false },
  controls: { a: defaultControls(1), b: defaultControls(1) },
  xfader: 0,
  quantize: true,
  transport: { kind: 'decks' },
  plan: null,
  planLoading: false,
  selectedCand: null,
  technique: null,
  ghost: null,
  coachOn: false,
  toasts: [],
  locked: false,
  bPlayOverride: null,
  setBPlayOverride: (bPlayOverride) => set({ bPlayOverride }),

  setMode: (mode) => set({ mode }),

  refreshTracks: async () => {
    try {
      const tracks = await api.tracks()
      set({ tracks })
    } catch (e) {
      get().toast(`Can't reach the Segue engine: ${(e as Error).message}`, 'error')
    }
  },

  getAnalysis: async (id) => {
    const cached = get().analyses[id]
    if (cached) return cached
    const an = await api.analysis(id)
    set(s => ({ analyses: { ...s.analyses, [id]: an } }))
    return an
  },

  loadDeck: async (d, id) => {
    const t = get().tracks.find(x => x.id === id)
    if (t && t.status !== 'ready') {
      get().toast('That track is still being analysed.', 'info')
      return
    }
    set(s => ({ deckLoading: { ...s.deckLoading, [d]: true } }))
    try {
      const e = engine()
      await e.resume()
      const [buf] = await Promise.all([e.fetchBuffer(api.audioUrl(id)), get().getAnalysis(id)])
      e.mix.stop()
      e.decks[d].load(buf, id)
      set(s => ({ deck: { ...s.deck, [d]: id }, transport: { kind: 'decks' }, locked: false }))
      const { deck } = get()
      if (deck.a && deck.b && deck.a !== deck.b) get().fetchPlan()
    } catch (e) {
      get().toast(`Couldn't load the track: ${(e as Error).message}`, 'error')
    } finally {
      set(s => ({ deckLoading: { ...s.deckLoading, [d]: false } }))
    }
  },

  setControl: (d, k, v) => set(s => ({ controls: { ...s.controls, [d]: { ...s.controls[d], [k]: v } } })),
  setControls: (a, b) => set(s => ({ controls: { a: { ...s.controls.a, ...a }, b: { ...s.controls.b, ...b } } })),
  resetMixer: () => set({ controls: { a: defaultControls(1), b: defaultControls(1) }, xfader: 0 }),
  setXfader: (xfader) => set({ xfader }),
  setTransport: (transport) => set({ transport }),

  fetchPlan: async () => {
    const { deck } = get()
    if (!deck.a || !deck.b) return
    set({ planLoading: true })
    try {
      const plan = await api.plan(deck.a, deck.b)
      set({ plan, selectedCand: plan.candidates[0]?.id ?? null, technique: null })
    } catch (e) {
      get().toast((e as Error).message, 'error')
      set({ plan: null })
    } finally {
      set({ planLoading: false })
    }
  },

  selectCand: (selectedCand) => set({ selectedCand, technique: null }),
  setTechnique: (technique) => set({ technique }),
  setGhost: (ghost) => set({ ghost }),
  setLocked: (locked) => set({ locked }),
  setQuantize: (quantize) => set({ quantize }),

  toast: (text, tone = 'info') => {
    const id = ++toastId
    set(s => ({ toasts: [...s.toasts, { id, text, tone }] }))
    setTimeout(() => set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })), 4200)
  },
}))

// Keep the Web Audio graph in sync with the mixer state.
useStore.subscribe((s, prev) => {
  if (s.controls === prev.controls && s.xfader === prev.xfader && s.deck === prev.deck) return
  const a = s.deck.a ? s.analyses[s.deck.a] : null
  engine().apply(s.controls.a, s.controls.b, s.xfader, a?.beat_period ?? 0.5)
})

/** Where each deck's playhead is right now, in seconds into its track. */
export function deckPositions(): Record<DeckId, number | null> {
  const s = useStore.getState()
  const e = engine()
  if (s.transport.kind === 'mix') {
    const r = s.transport.render
    const t = e.mix.position()
    if (s.transport.variant === 'baseline') return { a: null, b: null }
    return {
      a: r.a_start + t,
      b: t >= r.lead ? r.b_start + (t - r.lead) * r.tempo_ratio : r.b_start - (r.lead - t) * r.tempo_ratio,
    }
  }
  return {
    a: s.deck.a ? e.decks.a.position() : null,
    b: s.deck.b ? e.decks.b.position() : null,
  }
}
