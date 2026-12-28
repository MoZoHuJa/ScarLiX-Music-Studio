// ScarLiX shell model (Milestone 1): the six Child Mode spaces from spec §3
// and how each maps onto real upstream functionality. Pure data + pure
// functions so the mapping is unit-testable without a DOM.
//
// Honesty rule (spec §13.3): a space is 'ready' only when it opens a working
// upstream workflow today, 'partial' when only part of the spec idea exists
// upstream, and the UI must say so in plain language.

export type ChildSpaceId =
  | 'my-songs'
  | 'vocal-studio'
  | 'keyboard-studio'
  | 'beat-studio'
  | 'sound-lab'
  | 'my-albums'

export type ShellMode = 'child' | 'parent'
export type ParentView = 'home' | 'audio' | 'plugins-samples' | 'diagnostics' | 'connect-phone' | 'advanced' | 'settings'

export interface ChildSpace {
  id: ChildSpaceId
  label: string
  tagline: string
  icon: string
  color: string
  /** ready = working upstream workflow; partial = only part exists upstream */
  availability: 'ready' | 'partial'
  /** plain-language note shown in the space when it is not fully ready */
  note?: string
  /** which existing upstream surface the space embeds */
  surface: 'my-songs' | 'vocal-studio' | 'keyboard-studio' | 'beat-studio' | 'samples' | 'album-overview'
}

export const CHILD_SPACES: ChildSpace[] = [
  {
    id: 'my-songs',
    label: 'My Songs',
    tagline: 'Start a new song or open one you made',
    icon: '🎵',
    color: '#7c3aed',
    availability: 'ready',
    surface: 'my-songs'
  },
  {
    id: 'vocal-studio',
    label: 'Vocal Studio',
    tagline: 'Sing and record your voice',
    icon: '🎤',
    color: '#db2777',
    availability: 'ready',
    note: 'Press Record, sing, press Stop. Your takes wait for you below — pick the best one. A grown-up sets up the microphone in Parent Mode.',
    surface: 'vocal-studio'
  },
  {
    id: 'keyboard-studio',
    label: 'Keyboard Studio',
    tagline: 'Play the keyboard and see your notes',
    icon: '🎹',
    color: '#2563eb',
    availability: 'ready',
    note: 'Play a connected keyboard, or the big keys on screen. Record your playing and see your notes.',
    surface: 'keyboard-studio'
  },
  {
    id: 'beat-studio',
    label: 'Beat Studio',
    tagline: 'Make drum beats for your song',
    icon: '🥁',
    color: '#d97706',
    availability: 'ready',
    note: 'Tap the big drum pads, or build a beat square by square. It plays with the rest of your song.',
    surface: 'beat-studio'
  },
  {
    id: 'sound-lab',
    label: 'Sound Lab',
    tagline: 'Listen to sounds and add them to your song',
    icon: '🔊',
    color: '#059669',
    availability: 'partial',
    note: 'You can listen to samples and add them to your song. A grown-up adds sample folders in Parent Mode.',
    surface: 'samples'
  },
  {
    id: 'my-albums',
    label: 'My Albums',
    tagline: 'See the album you are making',
    icon: '💿',
    color: '#0891b2',
    availability: 'partial',
    note: 'Here you can see your album and its songs. Putting songs in order and exporting the album is done with a grown-up in Parent Mode for now.',
    surface: 'album-overview'
  }
]

export function spaceById(id: ChildSpaceId): ChildSpace {
  const found = CHILD_SPACES.find((s) => s.id === id)
  if (!found) throw new Error(`Unknown child space: ${id}`)
  return found
}

export type ShellScreen = 'child' | 'parent-gate' | 'parent-home' | 'parent-audio' | 'parent-plugins-samples' | 'parent-diagnostics' | 'parent-connect-phone' | 'parent-advanced' | 'parent-settings'

/**
 * Which top-level screen the shell shows. Parent screens are unreachable
 * without a verified PIN (`parentUnlocked`), whatever the persisted state
 * says — the app always starts in Child Mode, locked.
 */
export function resolveShellScreen(mode: ShellMode, parentUnlocked: boolean, parentView: ParentView): ShellScreen {
  if (mode !== 'parent') return 'child'
  if (!parentUnlocked) return 'parent-gate'
  if (parentView === 'audio') return 'parent-audio'
  if (parentView === 'plugins-samples') return 'parent-plugins-samples'
  if (parentView === 'diagnostics') return 'parent-diagnostics'
  if (parentView === 'connect-phone') return 'parent-connect-phone'
  if (parentView === 'advanced') return 'parent-advanced'
  if (parentView === 'settings') return 'parent-settings'
  return 'parent-home'
}
