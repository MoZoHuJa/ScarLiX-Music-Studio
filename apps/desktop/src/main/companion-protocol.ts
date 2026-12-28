// ScarLiX Mobile Companion protocol (Milestone 4, spec §6): the pure,
// testable core of the phone pairing service. No sockets, no Electron, no
// filesystem here — companion.ts wires this logic to an HTTPS listener and
// the renderer. Everything a phone can ask for is enumerated below; there
// is deliberately no command that deletes projects, changes settings or
// touches files (spec §6.1, §12).

import { createHash, randomBytes, timingSafeEqual } from 'crypto'

export const COMPANION_PROTOCOL_VERSION = 1
export const COMPANION_PORT = 38766

export type CompanionRole = 'microphone' | 'sample-player' | 'remote-control'
export const COMPANION_ROLES: CompanionRole[] = ['microphone', 'sample-player', 'remote-control']

export function isCompanionRole(value: unknown): value is CompanionRole {
  return value === 'microphone' || value === 'sample-player' || value === 'remote-control'
}

/** Validate a role list coming from the Parent UI; duplicates collapse. */
export function parseRoles(value: unknown): CompanionRole[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > COMPANION_ROLES.length) return null
  const roles: CompanionRole[] = []
  for (const item of value) {
    if (!isCompanionRole(item)) return null
    if (!roles.includes(item)) roles.push(item)
  }
  return roles
}

// ── commands a paired phone may send ────────────────────────────────────────

export const PAD_IDS = ['kick', 'snare', 'clap', 'hat', 'open-hat', 'crash'] as const
export type PadId = (typeof PAD_IDS)[number]

/** Bank/pad IDs are stable desktop-owned identifiers (companion-banks.ts). */
const BANK_OR_PAD_ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,79}$/
export const isBankOrPadId = (value: unknown): value is string =>
  typeof value === 'string' && BANK_OR_PAD_ID.test(value)

export type CompanionCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'stop' }
  | { type: 'record-start' }
  | { type: 'record-stop' }
  | { type: 'count-in-toggle' }
  | { type: 'pad'; bankId?: string; padId: string; velocity?: number }

export const COMMAND_TYPES = [
  'play', 'pause', 'stop', 'record-start', 'record-stop', 'count-in-toggle', 'pad'
] as const

/** Which role a command needs. The microphone role grants no commands;
 *  it gates the /v1/mic/* audio stream instead (Milestone 6). */
export function roleForCommand(command: CompanionCommand): CompanionRole {
  return command.type === 'pad' ? 'sample-player' : 'remote-control'
}

/**
 * Strict schema validation for a command body: a plain object with a known
 * `type` and no unexpected fields. Unknown commands are rejected, never
 * ignored (spec §6.5, §12).
 */
export function parseCommand(value: unknown): CompanionCommand | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const body = value as Record<string, unknown>
  const keys = Object.keys(body)
  if (body.type === 'pad') {
    // Milestone 5: {bankId, padId, velocity?}. A bare M4 padId ('kick')
    // without bankId still parses and means the default drum bank.
    if (!keys.every((k) => k === 'type' || k === 'bankId' || k === 'padId' || k === 'velocity')) return null
    if (!isBankOrPadId(body.padId)) return null
    if (body.bankId !== undefined && !isBankOrPadId(body.bankId)) return null
    if (body.velocity !== undefined &&
        (typeof body.velocity !== 'number' || !Number.isInteger(body.velocity) ||
         body.velocity < 1 || body.velocity > 127)) return null
    return {
      type: 'pad',
      ...(body.bankId !== undefined ? { bankId: body.bankId } : {}),
      padId: body.padId,
      ...(body.velocity !== undefined ? { velocity: body.velocity } : {})
    }
  }
  if (typeof body.type !== 'string' || !(COMMAND_TYPES as readonly string[]).includes(body.type)) return null
  if (keys.length !== 1) return null
  return { type: body.type } as CompanionCommand
}

// ── secrets: pairing codes, QR secret, device tokens ────────────────────────
// Plaintext secrets exist only in memory and in the one response that hands
// them to the phone. At rest (and in logs) there are only SHA-256 hashes.

export const PAIRING_CODE_TTL_MS = 5 * 60_000
export const PAIRING_REQUEST_TTL_MS = 2 * 60_000

/** A 6-digit code a parent can read aloud / type on the phone. */
export function generatePairingCode(random: (n: number) => Buffer = randomBytes): string {
  // rejection sampling so every code 000000–999999 is equally likely
  for (;;) {
    const n = random(3).readUIntBE(0, 3)
    if (n < 16_000_000) return String(n % 1_000_000).padStart(6, '0')
  }
}

export function isPairingCodeFormat(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{6}$/.test(value)
}

/** High-entropy secret carried only inside the short-lived QR payload. */
export function generatePairingSecret(random: (n: number) => Buffer = randomBytes): string {
  return random(32).toString('base64url')
}

/** Long-lived per-device token, handed to the phone exactly once. */
export function generateDeviceToken(random: (n: number) => Buffer = randomBytes): string {
  return random(32).toString('base64url')
}

export function generateId(random: (n: number) => Buffer = randomBytes): string {
  return random(16).toString('base64url')
}

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('base64url')
}

/** Constant-time check of a presented secret against a stored hash. */
export function secretMatchesHash(secret: unknown, expectedHash: string): boolean {
  if (typeof secret !== 'string' || secret.length === 0 || secret.length > 256) return false
  const actual = Buffer.from(hashSecret(secret), 'utf8')
  const expected = Buffer.from(expectedHash, 'utf8')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function isDeviceTokenFormat(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
}

// ── pairing attempt rate limit ──────────────────────────────────────────────

/**
 * Failed pairing attempts are throttled per source address and globally:
 * after `maxFails` failures inside the window, further attempts are refused
 * for `lockMs`. Pure and clock-injected so it is unit-testable.
 */
export class PairingThrottle {
  private failures = new Map<string, number[]>()
  private lockedUntil = new Map<string, number>()

  constructor(
    private maxFails = 5,
    private windowMs = 60_000,
    private lockMs = 60_000
  ) {}

  /** Milliseconds left of the lockout for `key` at `now` (0 = allowed). */
  lockedForMs(key: string, now: number): number {
    return Math.max(0, (this.lockedUntil.get(key) ?? 0) - now)
  }

  recordFailure(key: string, now: number): void {
    const recent = (this.failures.get(key) ?? []).filter((t) => now - t < this.windowMs)
    recent.push(now)
    if (recent.length >= this.maxFails) {
      this.lockedUntil.set(key, now + this.lockMs)
      this.failures.delete(key)
    } else {
      this.failures.set(key, recent)
    }
  }

  recordSuccess(key: string): void {
    this.failures.delete(key)
    this.lockedUntil.delete(key)
  }
}

// ── device name hygiene ─────────────────────────────────────────────────────

/** A friendly device label from the phone: printable, bounded, no controls. */
export function parseDeviceName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (name.length === 0 || name.length > 60) return null
  return name
}

// ── QR payload ──────────────────────────────────────────────────────────────

export interface PairingQrPayload {
  v: number
  host: string
  port: number
  code: string
  secret: string
  /** SHA-256 fingerprint (hex, no colons) of the desktop TLS certificate,
   *  so the phone can pin it before trusting the connection. */
  fp: string
  desktop: string
}

export function encodeQrPayload(payload: PairingQrPayload): string {
  const q = new URLSearchParams({
    v: String(payload.v),
    h: payload.host,
    p: String(payload.port),
    c: payload.code,
    s: payload.secret,
    fp: payload.fp,
    d: payload.desktop
  })
  return `scarlix://pair?${q.toString()}`
}

export function decodeQrPayload(text: string): PairingQrPayload | null {
  try {
    const url = new URL(text)
    if (url.protocol !== 'scarlix:' || url.hostname !== 'pair') return null
    const v = Number(url.searchParams.get('v'))
    const host = url.searchParams.get('h') ?? ''
    const port = Number(url.searchParams.get('p'))
    const code = url.searchParams.get('c') ?? ''
    const secret = url.searchParams.get('s') ?? ''
    const fp = url.searchParams.get('fp') ?? ''
    const desktop = url.searchParams.get('d') ?? ''
    if (v !== COMPANION_PROTOCOL_VERSION) return null
    if (!host || host.length > 255 || !Number.isInteger(port) || port < 1 || port > 65535) return null
    if (!isPairingCodeFormat(code) || secret.length < 32 || !/^[0-9a-f]{64}$/.test(fp)) return null
    return { v, host, port, code, secret, fp, desktop: desktop.slice(0, 60) }
  } catch {
    return null
  }
}

// ── status the desktop reports to the phone ─────────────────────────────────

export interface CompanionStatus {
  songName: string
  isPlaying: boolean
  isRecording: boolean
  /** a track is armed and ready to record */
  armed: boolean
  countInBars: number
  currentBeat: number
  /** a phone-microphone take is being captured into the song (M6) */
  micRecording?: boolean
}

export const UNKNOWN_STATUS: CompanionStatus = {
  songName: '',
  isPlaying: false,
  isRecording: false,
  armed: false,
  countInBars: 0,
  currentBeat: 0,
  micRecording: false
}

/** Defensive parse of a status report coming from the renderer over IPC. */
export function parseStatus(value: unknown): CompanionStatus | null {
  if (typeof value !== 'object' || value === null) return null
  const s = value as Record<string, unknown>
  if (typeof s.songName !== 'string' || s.songName.length > 200) return null
  if (typeof s.isPlaying !== 'boolean' || typeof s.isRecording !== 'boolean' || typeof s.armed !== 'boolean') return null
  if (typeof s.countInBars !== 'number' || !Number.isFinite(s.countInBars)) return null
  if (typeof s.currentBeat !== 'number' || !Number.isFinite(s.currentBeat)) return null
  return {
    songName: s.songName,
    isPlaying: s.isPlaying,
    isRecording: s.isRecording,
    armed: s.armed,
    countInBars: Math.max(0, Math.min(4, Math.round(s.countInBars))),
    currentBeat: Math.max(0, s.currentBeat),
    micRecording: s.micRecording === true
  }
}

/** Strict schema for POST /v1/bank — choose this device's pad bank. */
export function parseBankSelection(value: unknown): { bankId: string } | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const body = value as Record<string, unknown>
  if (Object.keys(body).length !== 1 || !isBankOrPadId(body.bankId)) return null
  return { bankId: body.bankId }
}
