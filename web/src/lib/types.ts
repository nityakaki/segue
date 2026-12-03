export type TrackStatus = 'queued' | 'analyzing' | 'ready' | 'error'

export interface Track {
  id: string
  title: string
  artist: string | null
  album: string | null
  artwork: string | null
  source: 'local' | 'upload' | 'deezer' | 'audius' | 'itunes'
  duration: number | null
  bpm: number | null
  key: string | null
  camelot: string | null
  energy: number | null
  is_preview: number
  status: TrackStatus
  error: string | null
  created_at: number
}

export interface Section {
  label: 'intro' | 'build' | 'drop' | 'breakdown' | 'groove' | 'outro'
  start: number
  end: number
  energy: number
  bar_index: number
}

export interface WaveformData {
  fps: number
  length: number
  low: string
  mid: string
  high: string
  peak: string
}

export interface Analysis {
  duration: number
  bpm: number
  bpm_confidence: number
  beat_period: number
  grid_offset: number
  downbeat_phase: number
  beats: number[]
  bars: number[]
  phrases: number[]
  key: string
  camelot: string
  key_confidence: number
  loudness_db: number
  bar_energy: number[]
  bar_low: number[]
  bar_mid: number[]
  bar_high: number[]
  sections: Section[]
  is_preview: boolean
  waveform: WaveformData
}

export type FeatureName =
  | 'energy_match' | 'energy_flow' | 'key' | 'tempo' | 'exit_position'
  | 'entry_position' | 'exit_section' | 'entry_section' | 'bass_room' | 'vocal_room' | 'dj_exit' | 'dj_entry' | 'dj_pair'

export interface Candidate {
  id: string
  a_out: number
  b_in: number
  n_bars: number
  a_section: string
  b_section: string
  energy_a: number
  energy_b: number
  tempo_ratio: number
  key_move: string
  features: Record<FeatureName, number>
  score: number
  contributions: Record<FeatureName, number>
  strengths: FeatureName[]
  weaknesses: FeatureName[]
  rank?: number
  technique?: { id: string; name: string; reason: string }
  explanation?: string
}

export interface TrackSummary {
  id: string
  title: string
  artist: string | null
  bpm: number
  key: string
  camelot: string
  key_confidence: number
  duration: number
  is_preview: boolean
}

export interface Plan {
  a: TrackSummary
  b: TrackSummary
  compatibility: { key_score: number; key_move: string; tempo_ratio: number; stretch_pct: number; overall: number; pair_probability: number | null }
  candidates: Candidate[]
  n_considered: number
  model: { source: string; n_ratings: number }
  features: { name: FeatureName; label: string; meaning: string }[]
  techniques: { id: string; name: string; tagline: string }[]
}

export type Lane = [number, number][]
export type Control =
  | 'a_vol' | 'b_vol' | 'a_low' | 'b_low' | 'a_mid' | 'b_mid' | 'a_high' | 'b_high'
  | 'a_filter' | 'b_filter' | 'a_echo'

export interface TechniqueStep { beat: number; title: string; detail: string; controls: string[] }

export interface Technique {
  id: string
  name: string
  tagline: string
  beats: number
  lanes: Partial<Record<Control, Lane>>
  reason: string
  steps: TechniqueStep[]
}

export interface RenderResult {
  id: string
  url: string
  duration: number
  lead: number
  transition: number
  tail: number
  beat_period: number
  tempo_ratio: number
  a_start: number
  b_start: number
  a_out: number
  b_in: number
  fps: number
  automation: Record<Control, number[]>
  technique: Technique
  candidate: Candidate
}

export interface BaselineResult { id: string; url: string; duration: number; lead: number; transition: number }

export interface TeacherPlan {
  candidate: Candidate
  technique: Technique
  beat_period: number
  a_out: number
  b_in: number
  tempo_ratio: number
  practice_start: number
  a: TrackSummary
  b: TrackSummary
}

export interface GradeResult {
  score: number
  grade: 'S' | 'A' | 'B' | 'C' | 'D'
  metrics: Record<string, { label: string; score: number; weight: number }>
  details?: { timing_error_ms: number; timing_error_beats: number; tempo_drift_ms: number; bass_clash: number; level_deviation: number }
  strongest?: string
  tips: string[]
  summary?: string
  trace?: { beats: number[]; a_vol: number[]; b_vol: number[]; a_vol_target: number[]; b_vol_target: number[]; clash: number[] }
  history?: { score: number; grade: string; created_at: number }[]
}

export interface CatalogItem {
  id: string
  title: string
  artist: string
  album: string
  artwork: string
  duration: number
  preview: string
  explicit: boolean
}

export interface ModelInfo {
  weights: Record<string, number>
  bias: number
  n_ratings: number
  trained_at: number | null
  source: string
  features: { name: string; label: string; meaning: string; weight: number; prior: number }[]
}

export interface Stats {
  blind: { trials: number; segue_wins: number; win_rate: number | null; ci95: [number, number] | null }
  ratings: { count: number; mean: number | null }
  performances: { score: number; grade: string; technique: string; created_at: number }[]
  library: { tracks: number }
}

export interface ModelCard {
  name: string
  dataset: string
  what: string
  algorithm: string
  metrics: Record<string, number | string | Record<string, unknown>>
  importance: { feature: string; value: number }[]
  trained_at: number
  [k: string]: unknown
}

export interface MlCards { cue_model: ModelCard | null; pair_model: ModelCard | null; ranker: ModelInfo }

export type Level = 0 | 1 | 2 | 3
export type Assist = 'guided' | 'coached' | 'test'

export interface Profile {
  level: Level
  goals: string[]
  genres: string[]
  style: 'smooth' | 'energy' | 'creative'
  assist: Assist
  completed_at: number
}

export interface User { id: number; name: string; email: string; profile: Profile | null }
export interface AuthResult { token: string; user: User }
export interface Progress {
  sessions: number
  best_by_technique: Record<string, number>
  recent: { score: number; grade: string; technique: string; created_at: number }[]
  ratings: number
  xp: number
  level: number
  level_name: string
  level_at: number
  next_at: number | null
  next_name: string | null
  games_played: number
  skills: Record<string, { mastery: number; tried: number; of: number }>
  streak: number
  weakest: string | null
  practiced_today: boolean
}

export interface LeaderRow { name: string; points: number; accuracy: number }
