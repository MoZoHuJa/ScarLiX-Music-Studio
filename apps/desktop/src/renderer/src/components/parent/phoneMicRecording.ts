// Capturing a phone-microphone stream into the project (Milestone 6,
// spec §6.1/§8). Pure transformations: released PCM16 frames become a WAV
// file (saved through the existing recording IPC, like a desktop take)
// and an audio clip on a distinct "Phone Microphone" track, so the take
// plays, saves, reopens and exports through the existing engine. Project
// metadata remembers the source label and format — never pairing secrets.
import type { Clip, Project, Track } from '../../types'
import { tr, trf } from '../../i18n/tr'

export interface PhoneMicTakeMeta {
  deviceLabel: string
  sampleRate: number
  channels: number
  encoding: string
  recordedAt: string
  /** stream ended early (disconnect/revoke); the partial take was kept */
  partial: boolean
  lostFrames: number
}

/** Encode mono PCM16LE samples as a complete WAV file. */
export function encodePcm16Wav(pcm: Uint8Array, sampleRate: number): Uint8Array {
  const dataSize = pcm.length - (pcm.length % 2)
  const out = new Uint8Array(44 + dataSize)
  const view = new DataView(out.buffer)
  const str = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  str(0, 'RIFF'); view.setUint32(4, 36 + dataSize, true); str(8, 'WAVE')
  str(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true)
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  str(36, 'data'); view.setUint32(40, dataSize, true)
  out.set(pcm.subarray(0, dataSize), 44)
  return out
}

/** Peak/RMS/duration of mono PCM16LE, for honest take reporting. */
export function pcm16Stats(pcm: Uint8Array, sampleRate: number): {
  seconds: number; peak: number; rms: number
} {
  const samples = Math.floor(pcm.length / 2)
  const view = new DataView(pcm.buffer, pcm.byteOffset, samples * 2)
  let peak = 0
  let sum = 0
  for (let i = 0; i < samples; i++) {
    const v = view.getInt16(i * 2, true) / 32768
    peak = Math.max(peak, Math.abs(v))
    sum += v * v
  }
  return {
    seconds: sampleRate > 0 ? samples / sampleRate : 0,
    peak,
    rms: samples ? Math.sqrt(sum / samples) : 0
  }
}

export interface PhoneMicRecording {
  deviceLabel: string
  /** WAV file saved through the recording IPC */
  audioFile: string
  /** transport position where capture started, in beats */
  startBeat: number
  seconds: number
  sampleRate: number
  channels: number
  encoding: string
  recordedAt: string
  partial: boolean
  lostFrames: number
}

/**
 * Apply one finished phone-mic take to the project, returning a new
 * project (previous object untouched, so one Undo removes the take and
 * any track created for it — same discipline as pad capture).
 */
export function applyPhoneMicRecording(
  project: Project,
  take: PhoneMicRecording,
  newId: () => string
): Project {
  if (!(take.seconds > 0) || !take.audioFile) return project
  const tracks: Track[] = project.tracks.map((t) => ({
    ...t,
    clips: t.clips.map((c) => ({
      ...c,
      ...(c.notes ? { notes: c.notes.map((n) => ({ ...n })) } : {})
    }))
  }))
  const trackName = trf('Phone Microphone · {name}', { name: take.deviceLabel })
  const englishName = `Phone Microphone · ${take.deviceLabel}`
  let track = tracks.find(
    (t) => t.type === 'audio' && t.inputSource === 'companion-microphone' &&
      (t.name === trackName || t.name === englishName))
  if (!track) {
    track = {
      id: newId(),
      name: trackName,
      type: 'audio',
      color: '#0ea5e9',
      volume: 0.8,
      pan: 0,
      muted: false,
      soloed: false,
      clips: [],
      inputSource: 'companion-microphone',
      inputDevice: take.deviceLabel
    }
    tracks.push(track)
  }
  const durationBeats = Math.max(0.05, (take.seconds * (project.bpm || 120)) / 60)
  const clip: Clip = {
    id: newId(),
    name: take.partial ? tr('Phone microphone (partial — connection lost)') : tr('Phone microphone'),
    startTime: Math.max(0, take.startBeat),
    duration: durationBeats,
    audioFile: take.audioFile,
    color: '#0ea5e9'
  }
  track.clips.push(clip)
  track.clips.sort((a, b) => a.startTime - b.startTime)

  const sources = [...(project.companionMic?.sources ?? [])]
  const meta: PhoneMicTakeMeta = {
    deviceLabel: take.deviceLabel,
    sampleRate: take.sampleRate,
    channels: take.channels,
    encoding: take.encoding,
    recordedAt: take.recordedAt,
    partial: take.partial,
    lostFrames: take.lostFrames
  }
  const index = sources.findIndex((s) => s.deviceLabel === take.deviceLabel)
  if (index < 0) sources.push(meta)
  else sources[index] = meta

  return {
    ...project,
    tracks,
    companionMic: { sources },
    updatedAt: new Date().toISOString()
  }
}
