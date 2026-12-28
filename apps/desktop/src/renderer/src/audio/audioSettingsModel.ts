// ScarLiX Milestone 3: pure model + validation for the audio device settings
// (Parent Mode → Audio setup). The engine side lives in audio/output.ts,
// which persists these settings and applies them (output device via
// setSinkId, sample rate/buffer via AudioContext options, ASIO/other drivers
// through the JUCE plugin host). Keeping validation pure makes it testable
// without a sound card and keeps garbage out of localStorage: a value the
// engine cannot apply is replaced by the safe default, never passed on.

export interface AudioSettings {
  driver: 'windows' | 'asio'
  outputId: string          // '' = the system default device
  inputId: string           // '' = the system default device, 'none' = no input
  sampleRate: number        // 0 = what the device uses
  buffer: number            // samples; 0 = automatic (small)
  compensationMs: number    // recordings are moved this much earlier (driver error compensation)
  // driver 'asio': the sound plays through the plugin host on a device of a JUCE driver type (ASIO, Windows Audio, ...)
  hostType: string          // 'ASIO', 'Windows Audio', 'DirectSound' ...
  hostDevice: string        // '' = the first device of that type
  hostRate: number          // the device's sample rate (the app runs at it); 0 = the device's own
  hostBuffer: number        // samples; 0 = the driver's
  hostChannel: number       // first output channel (0 = outputs 1/2, 2 = outputs 3/4, ...)
}

export const AUDIO_DEFAULTS: AudioSettings = {
  driver: 'windows', outputId: '', inputId: '', sampleRate: 0, buffer: 0,
  compensationMs: 0, hostType: 'ASIO', hostDevice: '', hostRate: 0,
  hostBuffer: 0, hostChannel: 0
}

/** sample rates the standard (Web Audio) driver offers; 0 = automatic */
export const AUDIO_SAMPLE_RATES = [44100, 48000, 88200, 96000]
/** buffer sizes the standard driver offers; 0 = automatic */
export const AUDIO_BUFFERS = [64, 128, 256, 512, 1024, 2048, 4096]
/** driver error compensation is a small correction, not a time machine */
export const MAX_COMPENSATION_MS = 1000

export const isValidSampleRate = (v: unknown): v is number =>
  v === 0 || (typeof v === 'number' && AUDIO_SAMPLE_RATES.includes(v))

export const isValidBuffer = (v: unknown): v is number =>
  v === 0 || (typeof v === 'number' && AUDIO_BUFFERS.includes(v))

const str = (v: unknown, max: number, fallback = ''): string =>
  typeof v === 'string' ? v.slice(0, max) : fallback

const intIn = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.min(max, Math.max(min, Math.round(v)))
    : fallback

/**
 * A settings object the engine can actually apply, whatever was stored or
 * patched in. Unknown fields are dropped; out-of-range numbers fall back to
 * the automatic/default value instead of breaking playback.
 */
export function sanitizeAudioSettings(raw: unknown): AudioSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<AudioSettings>
  const compensation = typeof r.compensationMs === 'number' && Number.isFinite(r.compensationMs)
    ? Math.min(MAX_COMPENSATION_MS, Math.max(-MAX_COMPENSATION_MS, r.compensationMs))
    : 0
  return {
    driver: r.driver === 'asio' ? 'asio' : 'windows',
    outputId: str(r.outputId, 512),
    inputId: str(r.inputId, 512),
    sampleRate: isValidSampleRate(r.sampleRate) ? r.sampleRate : 0,
    buffer: isValidBuffer(r.buffer) ? r.buffer : 0,
    compensationMs: compensation,
    hostType: str(r.hostType, 64, 'ASIO') || 'ASIO',
    hostDevice: str(r.hostDevice, 256),
    // the host device reports its own rates; accept any plausible device rate
    hostRate: r.hostRate === 0 ? 0 : intIn(r.hostRate, 8000, 384000, 0),
    // JUCE buffers are not always powers of two (e.g. 480), so range-check only
    hostBuffer: r.hostBuffer === 0 ? 0 : intIn(r.hostBuffer, 16, 8192, 0),
    hostChannel: intIn(r.hostChannel, 0, 126, 0)
  }
}

export function parseAudioSettings(json: string | null | undefined): AudioSettings {
  try { return sanitizeAudioSettings(JSON.parse(json ?? '{}')) } catch { return { ...AUDIO_DEFAULTS } }
}

export function serializeAudioSettings(s: AudioSettings): string {
  return JSON.stringify(sanitizeAudioSettings(s))
}

/** one buffer of audio in milliseconds; null when rate or buffer is automatic/unknown */
export function bufferLatencyMs(buffer: number, sampleRate: number): number | null {
  if (!buffer || !sampleRate) return null
  return (buffer / sampleRate) * 1000
}

// ── input routing (which input of the interface a voice/audio track records) ──
// Same three choices the engine applies per track (audio/recInput.ts); the
// Parent Mode default is stored separately and applied to the song's
// audio/vocal tracks, so a child never has to think about In 1 vs In 2.
export type InputRouting = 'stereo' | 'in1' | 'in2'

export const INPUT_ROUTINGS: Array<{ id: InputRouting; label: string; hint: string }> = [
  { id: 'in1', label: 'Input 1 (mono)', hint: 'A microphone or instrument plugged into input 1 of the interface. It sits in the middle of the stereo picture.' },
  { id: 'in2', label: 'Input 2 (mono)', hint: 'A microphone or instrument plugged into input 2 of the interface. It sits in the middle of the stereo picture.' },
  { id: 'stereo', label: 'Inputs 1+2 (stereo)', hint: 'Both inputs together, left and right — for a stereo keyboard or two microphones.' }
]

export const isInputRouting = (v: unknown): v is InputRouting =>
  v === 'stereo' || v === 'in1' || v === 'in2'

export function parseInputRouting(raw: string | null | undefined): InputRouting {
  return isInputRouting(raw) ? raw : 'in1'
}
