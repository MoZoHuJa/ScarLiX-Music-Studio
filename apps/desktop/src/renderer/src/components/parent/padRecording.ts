// Capturing phone pad events into the project (Milestone 5, spec §6.6/§8).
//
// Pure project transformation: a pad event becomes ordinary project data —
// a MIDI note in a clip on a drum track (built-in kits), or an audio clip
// referencing the desktop sample file (custom banks) — so the performance
// plays, saves, reopens and exports through the existing engine. Bank
// metadata (IDs, labels, colours) is remembered in the project; pairing
// secrets and sample paths are not (the clip's own audioFile is the
// project's normal sample reference, exactly like an imported sample).
import type { Clip, CompanionPadBankMeta, Note, Project, Track } from '../../types'
import { tr, trf } from '../../i18n/tr'

export interface PadEvent {
  bankId: string
  bankLabel: string
  pad: {
    id: string
    label: string
    color: string
    kind: 'drum' | 'sample'
    kit?: 'drums' | 'kit808' | 'kit909'
    pitch?: number
    samplePath?: string
    sampleName?: string
  }
  velocity: number
  /** transport position when the event arrived, in beats */
  atBeat: number
  quantize: boolean
  /** sample pads: file length in seconds (from the desktop preview load) */
  sampleSeconds?: number
}

/** Snap to the nearest sixteenth note when quantize is on (labelled in UI). */
export function captureBeat(atBeat: number, quantize: boolean): number {
  const beat = Math.max(0, atBeat)
  return quantize ? Math.round(beat / 0.25) * 0.25 : beat
}

const KIT_LABELS: Record<string, string> = { drums: 'Drum Kit', kit808: '808 Kit', kit909: '909 Kit' }

function upsertBankMeta(project: Project, event: PadEvent): CompanionPadBankMeta[] {
  const banks = [...(project.companionPads?.banks ?? [])]
  const padMeta = {
    id: event.pad.id,
    label: event.pad.label,
    color: event.pad.color,
    kind: event.pad.kind,
    ...(event.pad.kit ? { kit: event.pad.kit } : {}),
    ...(event.pad.pitch !== undefined ? { pitch: event.pad.pitch } : {}),
    ...(event.pad.sampleName ? { sampleName: event.pad.sampleName } : {})
  }
  const index = banks.findIndex((b) => b.id === event.bankId)
  if (index < 0) {
    banks.push({ id: event.bankId, label: event.bankLabel, pads: [padMeta] })
  } else {
    const bank = banks[index]
    const pads = bank.pads.some((p) => p.id === padMeta.id)
      ? bank.pads.map((p) => (p.id === padMeta.id ? padMeta : p))
      : [...bank.pads, padMeta]
    banks[index] = { ...bank, label: event.bankLabel, pads }
  }
  return banks
}

function drumTrackFor(project: Project, kit: string): Track | undefined {
  return project.tracks.find(
    (t) => (t.type === 'midi' || t.type === 'instrument') && t.sound === kit &&
      (t.name.startsWith('Phone Beat') || t.name.startsWith(trf('Phone Beat · {kit}', { kit: '' }).trim())))
    ?? project.tracks.find(
      (t) => (t.type === 'midi' || t.type === 'instrument') && t.sound === kit)
}

function sampleTrackFor(project: Project, bankLabel: string): Track | undefined {
  return project.tracks.find((t) => t.type === 'audio' &&
    (t.name === `Phone Samples · ${bankLabel}` ||
      t.name === trf('Phone Samples · {bank}', { bank: bankLabel })))
}

/**
 * Apply one pad event to the project, returning a new project. IDs are
 * injected so the transformation is deterministic in tests. The caller
 * applies the result as a single store update, so one Undo removes the
 * captured event (and a track/clip created for it).
 */
export function applyPadEvent(
  project: Project,
  event: PadEvent,
  newId: () => string
): Project {
  const beat = captureBeat(event.atBeat, event.quantize)
  const banks = upsertBankMeta(project, event)
  // deep-copy clips/notes: history snapshots share the previous project
  // object, so mutating a clip in place would break Undo
  const tracks: Track[] = project.tracks.map((t) => ({
    ...t,
    clips: t.clips.map((c) => ({
      ...c,
      ...(c.notes ? { notes: c.notes.map((n) => ({ ...n })) } : {})
    }))
  }))

  if (event.pad.kind === 'drum') {
    const kit = event.pad.kit ?? 'drums'
    let track = drumTrackFor({ ...project, tracks }, kit)
    if (!track) {
      track = {
        id: newId(),
        name: trf('Phone Beat · {kit}', { kit: tr(KIT_LABELS[kit] ?? kit) }),
        type: 'midi',
        color: event.pad.color,
        volume: 0.8,
        pan: 0,
        muted: false,
        soloed: false,
        clips: [],
        sound: kit
      }
      tracks.push(track)
    }
    const clipName = trf('Phone pads · {bank}', { bank: event.bankLabel })
    let clip = track.clips.find((c) => (c.name === clipName || c.name === `Phone pads · ${event.bankLabel}`) && !c.audioFile)
    if (!clip) {
      clip = { id: newId(), name: clipName, startTime: 0, duration: 4, notes: [], color: event.pad.color }
      track.clips.push(clip)
    }
    const note: Note = {
      id: newId(),
      pitch: event.pad.pitch ?? 36,
      startTime: Math.max(0, beat - clip.startTime),
      duration: 0.25,
      velocity: Math.max(1, Math.min(127, Math.round(event.velocity)))
    }
    clip.notes = [...(clip.notes ?? []), note].sort(
      (a, b) => a.startTime - b.startTime || a.pitch - b.pitch)
    clip.duration = Math.max(clip.duration, note.startTime + note.duration)
  } else {
    if (!event.pad.samplePath) return project
    let track = sampleTrackFor({ ...project, tracks }, event.bankLabel)
    if (!track) {
      track = {
        id: newId(),
        name: trf('Phone Samples · {bank}', { bank: event.bankLabel }),
        type: 'audio',
        color: event.pad.color,
        volume: 0.8,
        pan: 0,
        muted: false,
        soloed: false,
        clips: []
      }
      tracks.push(track)
    }
    const seconds = event.sampleSeconds && event.sampleSeconds > 0 ? event.sampleSeconds : 1
    const duration = Math.max(0.25, (seconds * (project.bpm || 120)) / 60)
    const clip: Clip = {
      id: newId(),
      name: event.pad.label,
      startTime: beat,
      duration,
      audioFile: event.pad.samplePath,
      color: event.pad.color
    }
    track.clips.push(clip)
    track.clips.sort((a, b) => a.startTime - b.startTime)
  }

  return {
    ...project,
    tracks,
    companionPads: { banks },
    updatedAt: new Date().toISOString()
  }
}
