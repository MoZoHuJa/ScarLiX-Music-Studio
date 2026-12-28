// ScarLiX Child Mode workflow model (Milestone 2): the pure logic behind the
// simplified Vocal / Keyboard / Beat studios. Everything here is data in,
// data out — no DOM, no audio — so it is unit-testable, and the components
// stay a thin layer over the real upstream engine and project model.
//
// Honesty rule (spec §13.3): a beat pattern is stored as ordinary MIDI notes
// in an ordinary clip on a drum track, so it plays, saves, reopens and
// exports through the existing engine exactly like notes drawn in the
// piano roll. Nothing here invents a parallel project format.
import type { Clip, Note, Project, Track } from '../../types'
import { tr, trf } from '../../i18n/tr'

// ── which track is which ─────────────────────────────────────────────────────

export type ChildTrackKind = 'voice' | 'keyboard' | 'beat'

const DRUM_SOUNDS = ['drums', 'kit808', 'kit909']

export const isBeatTrack = (t: Track): boolean =>
  (t.type === 'midi' || t.type === 'instrument') && DRUM_SOUNDS.includes(t.sound ?? '')

export function vocalTrackOf(p: Project): Track | undefined {
  return p.tracks.find((t) => t.type === 'vocal')
    ?? p.tracks.find((t) => t.type === 'audio' && /voice|vocal|sing/i.test(t.name))
}

export function keyboardTrackOf(p: Project): Track | undefined {
  return p.tracks.find((t) => (t.type === 'midi' || t.type === 'instrument') && !isBeatTrack(t))
}

export function beatTrackOf(p: Project): Track | undefined {
  return p.tracks.find(isBeatTrack)
}

export function trackOfKind(p: Project, kind: ChildTrackKind): Track | undefined {
  return kind === 'voice' ? vocalTrackOf(p) : kind === 'keyboard' ? keyboardTrackOf(p) : beatTrackOf(p)
}

/** What a new child track of this kind looks like (the UI creates it verbatim). */
export function newChildTrack(kind: ChildTrackKind): { type: Track['type']; name: string; sound?: Track['sound'] } {
  switch (kind) {
    case 'voice': return { type: 'vocal', name: tr('My Voice') }
    case 'keyboard': return { type: 'midi', name: tr('Keyboard'), sound: 'keys' }
    case 'beat': return { type: 'midi', name: tr('Beat'), sound: 'drums' }
  }
}

/** Plain-language kind of any track, for the child track view. */
export function trackKindLabel(t: Track): string {
  if (isBeatTrack(t)) return tr('Beat')
  switch (t.type) {
    case 'vocal': return tr('Voice')
    case 'audio': return tr('Sound')
    case 'midi': case 'instrument': return tr('Keyboard')
    case 'group': return tr('Group of tracks')
  }
}

// ── Beat Studio: pads + 16-step pattern ──────────────────────────────────────

/** The six big pads. Pitches are General MIDI drum notes (audio/synth.ts). */
export interface DrumPad { id: string; label: string; icon: string; pitch: number }
export const DRUM_PADS: DrumPad[] = [
  { id: 'kick', label: 'Kick', icon: '🥁', pitch: 36 },
  { id: 'snare', label: 'Snare', icon: '🪘', pitch: 38 },
  { id: 'clap', label: 'Clap', icon: '👏', pitch: 39 },
  { id: 'hat', label: 'Hi-hat', icon: '🎩', pitch: 42 },
  { id: 'open-hat', label: 'Open hat', icon: '🔔', pitch: 46 },
  { id: 'crash', label: 'Crash', icon: '💥', pitch: 49 }
]

export const BEAT_STEPS = 16                    // one bar of sixteenth notes
export const BEAT_CLIP_NAME = 'Beat pattern'
/** Clip name as created in the current language; matching accepts both. */
export const beatClipName = (): string => tr(BEAT_CLIP_NAME)
export const BEAT_CLIP_BEATS = 4                // one 4/4 bar

/** grid[pad][step] — true means the drum plays on that step. */
export type BeatGrid = boolean[][]

export const emptyBeatGrid = (): BeatGrid =>
  DRUM_PADS.map(() => Array.from({ length: BEAT_STEPS }, () => false))

export function toggleBeatStep(grid: BeatGrid, pad: number, step: number): BeatGrid {
  return grid.map((row, i) => (i === pad ? row.map((on, j) => (j === step ? !on : on)) : [...row]))
}

export const beatGridIsEmpty = (grid: BeatGrid): boolean => grid.every((row) => row.every((on) => !on))

/** The pattern as ordinary MIDI notes for the pattern clip (startTime in beats). */
export function beatGridToNotes(grid: BeatGrid, velocity = 110): Array<Omit<Note, 'id'>> {
  const notes: Array<Omit<Note, 'id'>> = []
  grid.forEach((row, pad) => {
    row.forEach((on, step) => {
      if (on) notes.push({ pitch: DRUM_PADS[pad].pitch, startTime: step * 0.25, duration: 0.25, velocity })
    })
  })
  return notes.sort((a, b) => a.startTime - b.startTime || a.pitch - b.pitch)
}

/** Read a pattern back from clip notes (quantised to the nearest step). */
export function notesToBeatGrid(notes: Array<Pick<Note, 'pitch' | 'startTime'>> | undefined): BeatGrid {
  const grid = emptyBeatGrid()
  for (const n of notes ?? []) {
    const pad = DRUM_PADS.findIndex((d) => d.pitch === n.pitch)
    if (pad < 0) continue
    const step = Math.round(n.startTime / 0.25)
    if (step >= 0 && step < BEAT_STEPS) grid[pad][step] = true
  }
  return grid
}

function gridFromRows(rows: string[]): BeatGrid {
  return DRUM_PADS.map((_, i) => {
    const row = rows[i] ?? ''
    return Array.from({ length: BEAT_STEPS }, (_, step) => row[step] === 'x')
  })
}

/** Starter beats a child can load, listen to and change. Rows follow DRUM_PADS. */
export const BEAT_PRESETS: Array<{ id: string; label: string; grid: BeatGrid }> = [
  {
    id: 'rock', label: 'Rock beat',
    grid: gridFromRows(['x.......x.......', '....x.......x...', '................', 'x.x.x.x.x.x.x.x.', '................', 'x...............'])
  },
  {
    id: 'pop', label: 'Pop beat',
    grid: gridFromRows(['x.....x.x.......', '....x.......x...', '....x.......x...', 'x.xxx.xxx.xxx.x.', '..............x.', '................'])
  },
  {
    id: 'hiphop', label: 'Hip-hop beat',
    grid: gridFromRows(['x.....x...x.....', '....x.......x...', '................', 'x.x.x.xxx.x.x.x.', '................', '................'])
  }
]

/** The clip that holds the beat pattern on a beat track, if there is one. */
export function patternClipOf(track: Track): Clip | undefined {
  return track.clips.find((c) => (c.name === BEAT_CLIP_NAME || c.name === beatClipName()) && !c.audioFile)
    ?? track.clips.find((c) => !c.audioFile && (c.notes?.length ?? 0) > 0)
}

// ── Vocal Studio: takes ──────────────────────────────────────────────────────

export interface TakeInfo {
  key: string
  label: string
  clip: Clip
  /** set when the take lives in a take lane (loop recording); choosing it promotes it */
  laneId?: string
  /** true when this take is what the song plays now */
  chosen: boolean
}

/** Every recorded take on a track: clips on the track itself play; lane takes wait to be chosen. */
export function takeList(track: Track): TakeInfo[] {
  const playing = track.clips.filter((c) => c.audioFile)
  const takes: TakeInfo[] = playing.map((clip, i) => ({
    key: `clip:${clip.id}`,
    label: clip.name || trf('Take {n}', { n: i + 1 }),
    clip,
    chosen: true
  }))
  for (const lane of track.takes ?? []) {
    for (const clip of lane.clips) {
      if (!clip.audioFile) continue
      const chosen = playing.some((c) =>
        c.audioFile === clip.audioFile && Math.abs(c.startTime - clip.startTime) < 1e-6)
      takes.push({ key: `lane:${lane.id}:${clip.id}`, label: clip.name || lane.name, clip, laneId: lane.id, chosen })
    }
  }
  return takes.sort((a, b) => a.clip.startTime - b.clip.startTime)
}

/**
 * Cut `trimBeats` off the start of an audio clip. The file itself is never
 * touched — only where the clip starts reading it (`offset`, in seconds) —
 * so Undo and re-trimming always work. Returns null when nothing sensible
 * would be left.
 */
export function trimClipStartPatch(clip: Clip, trimBeats: number, bpm: number): Partial<Clip> | null {
  if (!clip.audioFile || trimBeats <= 0) return null
  const duration = clip.duration - trimBeats
  if (duration < 0.25) return null
  const spb = 60 / (clip.warpBpm || bpm || 120)
  return {
    startTime: clip.startTime + trimBeats,
    duration,
    offset: (clip.offset ?? 0) + trimBeats * spb
  }
}

/** Cut `trimBeats` off the end of a clip (audio or notes). Null if too little would remain. */
export function trimClipEndPatch(clip: Clip, trimBeats: number): Partial<Clip> | null {
  if (trimBeats <= 0 || clip.duration - trimBeats < 0.25) return null
  return { duration: clip.duration - trimBeats }
}

// ── Keyboard Studio ──────────────────────────────────────────────────────────

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
export const noteName = (pitch: number): string =>
  `${NOTE_NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 1}`

export const isBlackKey = (pitch: number): boolean => [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12)

export interface PianoKey { pitch: number; name: string; black: boolean; whiteIndex: number }

/** Two octaves of on-screen keys starting at a C (whiteIndex positions the black keys). */
export function pianoKeys(basePitch: number, octaves = 2): PianoKey[] {
  const keys: PianoKey[] = []
  let white = 0
  for (let pitch = basePitch; pitch < basePitch + octaves * 12; pitch++) {
    const black = isBlackKey(pitch)
    keys.push({ pitch, name: noteName(pitch), black, whiteIndex: black ? white - 1 : white })
    if (!black) white++
  }
  return keys
}

/** All notes of a track in playing order (for the simple piano-roll view). */
export function trackNotes(track: Track): Array<{ clip: Clip; note: Note }> {
  return track.clips
    .flatMap((clip) => (clip.notes ?? []).map((note) => ({ clip, note })))
    .sort((a, b) => (a.clip.startTime + a.note.startTime) - (b.clip.startTime + b.note.startTime))
}

// ── song position / length in plain words ────────────────────────────────────

export function songEndBeat(p: Project): number {
  return p.tracks.reduce(
    (end, t) => t.clips.reduce((e, c) => Math.max(e, c.startTime + c.duration), end), 0)
}

export const beatsToSeconds = (beats: number, bpm: number): number => (beats * 60) / (bpm || 120)

export function timeLabel(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** "Bar 3, beat 2" — where the playhead is, without DAW jargon. */
export function positionLabel(beat: number, beatsPerBar = 4): string {
  const per = Math.max(1, beatsPerBar)
  const bar = Math.floor(Math.max(0, beat) / per) + 1
  const inBar = Math.floor(Math.max(0, beat) % per) + 1
  return trf('Bar {bar}, beat {beat}', { bar, beat: inBar })
}

// ── export ───────────────────────────────────────────────────────────────────

export function exportFileName(songName: string, format: 'wav' | 'mp3'): string {
  const clean = songName.replace(/[\\/:*?"<>|]+/g, '_').trim() || tr('My Song')
  return `${clean}.${format}`
}

export interface WavStats { seconds: number; peak: number; rms: number; channels: number; sampleRate: number }

/** Measure a rendered WAV (PCM 16/24-bit): length, peak and RMS level. Null if not a WAV we made. */
export function wavPcmStats(bytes: Uint8Array): WavStats | null {
  if (bytes.length < 44) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number): string => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3])
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null
  let channels = 0
  let sampleRate = 0
  let bits = 0
  let dataAt = -1
  let dataLen = 0
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true)
    if (tag(at) === 'fmt ') {
      channels = view.getUint16(at + 10, true)
      sampleRate = view.getUint32(at + 12, true)
      bits = view.getUint16(at + 22, true)
    } else if (tag(at) === 'data') {
      dataAt = at + 8
      dataLen = Math.min(size, bytes.length - dataAt)
      break
    }
    at += 8 + size + (size % 2)
  }
  if (!channels || !sampleRate || dataAt < 0 || (bits !== 16 && bits !== 24)) return null
  const bytesPerSample = bits / 8
  const frames = Math.floor(dataLen / (bytesPerSample * channels))
  if (!frames) return null
  const full = bits === 16 ? 32768 : 8388608
  let peak = 0
  let sum = 0
  let count = 0
  for (let i = 0; i < frames * channels; i++) {
    const at = dataAt + i * bytesPerSample
    const raw = bits === 16
      ? view.getInt16(at, true)
      : (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)) << 8 >> 8
    const v = raw / full
    peak = Math.max(peak, Math.abs(v))
    sum += v * v
    count++
  }
  return { seconds: frames / sampleRate, peak, rms: Math.sqrt(sum / count), channels, sampleRate }
}
