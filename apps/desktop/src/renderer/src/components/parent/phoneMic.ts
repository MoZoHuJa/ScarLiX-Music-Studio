// Phone-microphone renderer state (Milestone 6, spec §6.1/§6.4): receives
// ordered PCM frames from the main-process jitter buffer, shows the named
// source with meter/quality, optionally monitors it (OFF by default —
// feedback, spec §6.4), and captures takes into the project as a distinct
// "Phone Microphone" track. A disconnect mid-take keeps the partial take.
import { nanoid } from 'nanoid'
import { markStep } from '../../shortcuts/history'
import { useAudioStore } from '../../stores/audio.store'
import { useProjectStore } from '../../stores/project.store'
import {
  applyPhoneMicRecording, encodePcm16Wav, pcm16Stats
} from './phoneMicRecording'
import { tr } from '../../i18n/tr'

export interface PhoneMicSourceState {
  deviceId: string
  deviceName: string
  streaming: boolean
  phoneMuted: boolean
  levelPeak: number
  levelRms: number
  quality: 'good' | 'weak' | 'poor' | 'silent'
  warning: string | null
  jitterMs: number
  lostFrames: number
  bufferedLatencyMs: number
  lastEndedPartial: boolean
  lastMessage: string | null
}

interface Capture {
  deviceId: string
  deviceName: string
  startBeat: number
  startedAtIso: string
  chunks: Uint8Array[]
  bytes: number
}

const SAMPLE_RATE = 48_000
const sources = new Map<string, PhoneMicSourceState>()
const listeners = new Set<() => void>()
let capture: Capture | null = null
let monitoring = false
let monitorCtx: AudioContext | null = null
let monitorNextAt = 0
let started = false

function notify(): void {
  for (const listener of listeners) listener()
}

export function subscribePhoneMic(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function phoneMicSources(): PhoneMicSourceState[] {
  return [...sources.values()]
}

export function phoneMicRecording(): boolean {
  return capture !== null
}

export function phoneMicMonitoring(): boolean {
  return monitoring
}

/** Monitoring is a parent choice, off by default (feedback risk). */
export function setPhoneMicMonitoring(on: boolean): void {
  monitoring = on
  if (!on) monitorNextAt = 0
  notify()
}

function blankSource(deviceId: string, deviceName: string): PhoneMicSourceState {
  return {
    deviceId, deviceName, streaming: false, phoneMuted: false,
    levelPeak: 0, levelRms: 0, quality: 'silent', warning: null,
    jitterMs: 0, lostFrames: 0, bufferedLatencyMs: 140,
    lastEndedPartial: false, lastMessage: null
  }
}

function monitorFrame(pcm: Uint8Array): void {
  if (!monitoring) return
  try {
    monitorCtx ??= new AudioContext({ sampleRate: SAMPLE_RATE })
    const ctx = monitorCtx
    if (ctx.state === 'suspended') void ctx.resume()
    const samples = Math.floor(pcm.length / 2)
    if (!samples) return
    const buffer = ctx.createBuffer(1, samples, SAMPLE_RATE)
    const channel = buffer.getChannelData(0)
    const view = new DataView(pcm.buffer, pcm.byteOffset, samples * 2)
    for (let i = 0; i < samples; i++) channel[i] = view.getInt16(i * 2, true) / 32768
    const source = ctx.createBufferSource()
    source.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = 0.8
    source.connect(gain).connect(ctx.destination)
    const at = Math.max(ctx.currentTime + 0.03, monitorNextAt)
    source.start(at)
    monitorNextAt = at + samples / SAMPLE_RATE
  } catch { /* monitoring is best-effort; recording continues */ }
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Start capturing the streaming phone mic into a take. */
export function startPhoneMicCapture(deviceId: string): { ok: boolean; error?: string } {
  const source = sources.get(deviceId)
  if (!source?.streaming) return { ok: false, error: tr('That phone microphone is not streaming yet.') }
  if (capture) return { ok: false, error: tr('A phone-microphone take is already recording.') }
  capture = {
    deviceId,
    deviceName: source.deviceName,
    startBeat: useAudioStore.getState().currentBeat,
    startedAtIso: new Date().toISOString(),
    chunks: [],
    bytes: 0
  }
  source.lastMessage = '● Recording the phone microphone into the song…'
  notify()
  return { ok: true }
}

/** Finish the current take and add it to the song (one Undo step). */
export async function finishPhoneMicCapture(
  partial: boolean,
  reason?: string
): Promise<{ ok: boolean; error?: string; seconds?: number }> {
  const done = capture
  capture = null
  if (!done) return { ok: false, error: tr('No phone-microphone take is recording.') }
  const source = sources.get(done.deviceId)
  const pcm = new Uint8Array(done.bytes)
  let offset = 0
  for (const chunk of done.chunks) {
    pcm.set(chunk, offset)
    offset += chunk.length
  }
  const stats = pcm16Stats(pcm, SAMPLE_RATE)
  if (stats.seconds < 0.05) {
    if (source) source.lastMessage = tr('That take was too short, so nothing was added.')
    notify()
    return { ok: false, error: tr('That take was too short.') }
  }
  try {
    const wav = encodePcm16Wav(pcm, SAMPLE_RATE)
    const audioFile = await window.api.files.saveRecording(wav)
    const store = useProjectStore.getState()
    const next = applyPhoneMicRecording(store.project, {
      deviceLabel: done.deviceName,
      audioFile,
      startBeat: done.startBeat,
      seconds: stats.seconds,
      sampleRate: SAMPLE_RATE,
      channels: 1,
      encoding: 'pcm_s16le',
      recordedAt: done.startedAtIso,
      partial,
      lostFrames: source?.lostFrames ?? 0
    }, nanoid)
    if (next !== store.project) {
      markStep()
      store.setProject(next)
    }
    if (source) {
      source.lastEndedPartial = partial
      source.lastMessage = partial
        ? `⚠️ Connection lost — the partial take (${stats.seconds.toFixed(1)} s) was kept in the song.`
        : `🎉 Phone-microphone take added to the song (${stats.seconds.toFixed(1)} s).`
    }
    notify()
    return { ok: true, seconds: stats.seconds }
  } catch (error) {
    if (source) source.lastMessage = tr('The phone-microphone take could not be saved.')
    notify()
    return { ok: false, error: error instanceof Error ? error.message : tr('Save failed.') }
  } finally {
    if (reason && source && !source.lastMessage) source.lastMessage = reason
  }
}

/** Wire main-process mic events into renderer state. Call once at startup. */
export function startPhoneMic(): () => void {
  const api = window.api.companion
  if (!api?.onMicEvent || started) return () => undefined
  started = true
  const off = api.onMicEvent((event) => {
    const source = sources.get(event.deviceId) ?? blankSource(event.deviceId, event.deviceName)
    source.deviceName = event.deviceName
    sources.set(event.deviceId, source)
    if (event.type === 'started') {
      source.streaming = true
      source.lastMessage = `🎤 ${event.deviceName} microphone is live.`
    } else if (event.type === 'frame') {
      source.streaming = true
      source.phoneMuted = event.muted
      source.levelPeak = event.levelPeak
      source.levelRms = event.levelRms
      source.quality = event.stats.quality
      source.warning = event.stats.warning
      source.jitterMs = event.stats.jitterMs
      source.lostFrames = event.stats.lostFrames
      source.bufferedLatencyMs = event.stats.bufferedLatencyMs
      const pcm = base64ToBytes(event.pcmBase64)
      if (capture && capture.deviceId === event.deviceId) {
        capture.chunks.push(pcm)
        capture.bytes += pcm.length
      }
      if (!event.muted) monitorFrame(pcm)
    } else if (event.type === 'stats') {
      source.quality = event.stats.quality
      source.warning = event.stats.warning
      source.jitterMs = event.stats.jitterMs
      source.lostFrames = event.stats.lostFrames
      source.bufferedLatencyMs = event.stats.bufferedLatencyMs
      source.levelPeak = event.stats.levelPeak
      source.levelRms = event.stats.levelRms
    } else if (event.type === 'ended') {
      source.streaming = false
      source.phoneMuted = false
      source.levelPeak = 0
      source.levelRms = 0
      source.quality = event.stats.quality
      source.warning = event.stats.warning
      source.jitterMs = event.stats.jitterMs
      source.lostFrames = event.stats.lostFrames
      source.lastEndedPartial = event.partial
      if (capture && capture.deviceId === event.deviceId) {
        // never silently discard: keep the partial take, labelled as such
        void finishPhoneMicCapture(event.partial, event.reason)
      } else if (!event.partial && !source.lastMessage?.includes('take')) {
        // do not overwrite the "take added" confirmation the parent is reading
        source.lastMessage = `🎤 ${event.deviceName} microphone stopped.`
      }
    }
    notify()
  })
  return () => {
    started = false
    off()
  }
}
