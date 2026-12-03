import type { Assist, Control, Level } from './types'

export interface Lesson {
  id: string
  n: number
  title: string
  skill: string
  technique: 'drop_cut' | 'echo_out' | 'bass_swap' | 'filter_sweep'
  bars: number
  minLevel: Level
  /** Controls you perform yourself. Everything else Segue moves for you. */
  focus: (Control | 'b_play')[]
  intro: string
}

export const LESSONS: Lesson[] = [
  {
    id: 'drop-on-the-one', n: 1, title: 'Drop on the one', skill: 'Timing', technique: 'drop_cut', bars: 1, minLevel: 0,
    focus: ['b_play'],
    intro: 'Every great transition starts on the first beat of a phrase. Count the bars with the countdown and start song B exactly on the one.',
  },
  {
    id: 'echo-out', n: 2, title: 'The echo out', skill: 'Clean exits', technique: 'echo_out', bars: 2, minLevel: 0,
    focus: ['a_echo', 'b_play'],
    intro: "Throw an echo on song A's last beat, then drop song B on the one. The echo hides the cut, so even songs that clash work.",
  },
  {
    id: 'first-blend', n: 3, title: 'Your first blend', skill: 'Fader control', technique: 'bass_swap', bars: 8, minLevel: 0,
    focus: ['b_play', 'b_vol', 'a_vol'],
    intro: 'Bring song B up under song A, then fade A away, smoothly, so the room never gets quieter or louder. Segue handles the EQ for you.',
  },
  {
    id: 'bass-swap', n: 4, title: 'The bass swap', skill: 'EQ', technique: 'bass_swap', bars: 8, minLevel: 1,
    focus: ['b_play', 'b_vol', 'a_vol', 'a_low', 'b_low'],
    intro: 'The move every club DJ uses: blend the tops, then swap the basslines on a downbeat so two kick drums never fight.',
  },
  {
    id: 'filter-sweep', n: 5, title: 'Filter sweep', skill: 'Filters', technique: 'filter_sweep', bars: 8, minLevel: 1,
    focus: ['b_play', 'b_vol', 'a_vol', 'a_filter', 'b_filter'],
    intro: 'Song A gets thinner through a high-pass while song B opens up from muffled to full. Use both hands: the keyboard lets you turn both filters at once, like a real controller.',
  },
]

export const ASSIST_INFO: Record<Assist, { label: string; text: string }> = {
  guided: { label: 'Guided', text: 'Segue cues and syncs song B for you, snaps your start to the beat, and shows ghost markers.' },
  coached: { label: 'Coached', text: 'You cue and sync song B yourself. Ghost markers and beat-snapping stay on.' },
  test: { label: 'Test me', text: 'No ghost markers, no beat-snapping. Just you, the decks and the grade.' },
}

export const LEVEL_FOR_ANSWER: Level[] = [0, 1, 2, 3]

export const DRILLS = [
  { id: 'beat-tap', title: 'Find the one', icon: '1', blurb: 'Tap on the first beat of every bar. The foundation of every mix.' },
  { id: 'phrase', title: 'Phrase radar', icon: '∿', blurb: 'Hit the button the moment a new phrase begins.' },
  { id: 'beatmatch', title: 'Beatmatch', icon: '≈', blurb: 'Song B drifts. Use the pitch fader and nudge to lock the kicks together.' },
  { id: 'keys', title: 'Key match', icon: '◎', blurb: 'Pick the song that blends in key. Learn the Camelot wheel.' },
]

export const PRACTICE_TECHNIQUES = [
  { id: 'bass_swap', name: 'Bass swap', blurb: 'Blend the tops, swap the basslines.', shape: <path d="M0 30 C30 30 40 10 60 10 S90 30 120 30" /> },
  { id: 'filter_sweep', name: 'Filter sweep', blurb: 'Thin A out, open B up.', shape: <path d="M0 34 L40 34 Q70 34 80 6 L120 6" /> },
  { id: 'echo_out', name: 'Echo out', blurb: 'Echo the last beat, drop B.', shape: <path d="M0 20 L30 20 M38 20 L52 20 M60 20 L68 20 M76 20 L80 20 M90 8 L90 32 M90 20 L120 20" /> },
  { id: 'drop_cut', name: 'Drop cut', blurb: 'Hard switch on the one.', shape: <path d="M0 30 L60 30 L60 10 L120 10" /> },
]

/** A free-practice "lesson" for any technique: you perform every control yourself. */
export function practiceLesson(technique: string): Lesson {
  const t = PRACTICE_TECHNIQUES.find(x => x.id === technique) ?? PRACTICE_TECHNIQUES[0]
  const focus: (Control | 'b_play')[] = {
    bass_swap: ['b_play', 'a_vol', 'b_vol', 'a_low', 'b_low'],
    filter_sweep: ['b_play', 'a_vol', 'b_vol', 'a_filter', 'b_filter', 'a_low'],
    echo_out: ['b_play', 'a_echo', 'a_vol'],
    drop_cut: ['b_play', 'a_vol'],
  }[t.id] as (Control | 'b_play')[]
  return {
    id: `practice-${t.id}`, n: 0, title: t.name, skill: 'Practice room', technique: t.id as Lesson['technique'],
    bars: 8, minLevel: 0, focus, intro: `${t.blurb} No hand-holding: you run every control for this move.`,
  }
}
