// ScarLiX Mobile Companion service (Milestone 4, spec §6): a small HTTPS
// listener in the Electron main process that lets a paired Android phone act
// as a remote control / sound-pad player for the desktop studio.
//
// Security shape (spec §6.3, §12):
// - Off by default; runs only after a parent turns it on in Parent Mode,
//   and stops with the app. It never auto-starts on launch.
// - Binds one LAN interface address chosen by the parent (never a blind
//   0.0.0.0), so it is not reachable from the public internet unless the
//   home router is misconfigured to forward it.
// - TLS with a per-install self-signed certificate (companion-cert.ts);
//   the phone pins its SHA-256 fingerprint from the QR payload.
// - Pairing needs a short-lived code (typed) or QR secret, expires in
//   5 minutes, is single-use, rate-limited, and still requires explicit
//   approval with roles on the desktop.
// - Each approved device gets its own token; only its SHA-256 hash is
//   stored (userData/companion-devices.json, mode 0600). Revoking deletes
//   the device and the token stops working immediately.
// - Commands are a closed, schema-validated set (companion-protocol.ts);
//   unknown commands and commands outside the device's roles are rejected.
//   The phone cannot delete projects, change settings or access files.
// - Secrets are never logged and never written to project files.

import * as fs from 'fs'
import * as https from 'https'
import type { IncomingMessage, ServerResponse } from 'http'
import * as os from 'os'
import { join } from 'path'
import {
  generateCompanionCertificate,
  parseCompanionCertificate,
  type CompanionCertificate
} from './companion-cert'
import {
  COMPANION_PORT,
  COMPANION_PROTOCOL_VERSION,
  PAIRING_CODE_TTL_MS,
  PAIRING_REQUEST_TTL_MS,
  PairingThrottle,
  UNKNOWN_STATUS,
  encodeQrPayload,
  generateDeviceToken,
  generateId,
  generatePairingCode,
  generatePairingSecret,
  hashSecret,
  isDeviceTokenFormat,
  isPairingCodeFormat,
  parseCommand,
  parseDeviceName,
  parseRoles,
  roleForCommand,
  secretMatchesHash,
  parseBankSelection,
  type CompanionCommand,
  type CompanionRole,
  type CompanionStatus
} from './companion-protocol'
import {
  DEFAULT_BANK_ID,
  DEFAULT_PAD_SETTINGS,
  adminBank,
  builtinBanks,
  findBank,
  findPad,
  isSamplePath,
  parseBankLabel,
  parseCustomBanks,
  parsePadColor,
  parsePadSettings,
  publicBank,
  type AdminBank,
  type PadRecordingSettings,
  type PublicBank,
  type StoredBank,
  type StoredPad
} from './companion-banks'
import {
  JitterBuffer, MIC_CHANNELS, MIC_ENCODING, MIC_FRAME_MS, MIC_JITTER_TARGET_MS,
  MIC_MAX_STREAM_MS, MIC_SAMPLE_RATE, MicFrameError, MicFrameParser,
  parseMicStart, parseMicStop, type MicStats
} from './companion-mic'

export interface CompanionDevice {
  id: string
  name: string
  roles: CompanionRole[]
  tokenHash: string
  createdAt: string
  lastSeenAt: number
  /** this device's chosen pad bank (Milestone 5), restored on reconnect */
  selectedBankId?: string
}

export interface PublicDevice {
  id: string
  name: string
  roles: CompanionRole[]
  createdAt: string
  connected: boolean
  lastSeenAt: number
  selectedBankId: string
  selectedBankLabel: string
}

export interface PublicPendingRequest {
  id: string
  deviceName: string
  requestedAt: number
  expiresAt: number
}

export interface CompanionMicSource {
  deviceId: string
  deviceName: string
  streaming: boolean
  phoneMuted: boolean
  desktopMuted: boolean
  startedAt: number | null
  format: { sampleRate: number; channels: number; encoding: string; frameMs: number }
  stats: MicStats | null
  lastEndedPartial: boolean
}

export type CompanionMicEvent =
  | { type: 'started'; deviceId: string; deviceName: string; sessionId: string }
  | {
      type: 'frame'; deviceId: string; deviceName: string; sessionId: string
      seq: number; pcmBase64: string; muted: boolean; concealed: boolean
      levelPeak: number; levelRms: number; stats: MicStats
    }
  | { type: 'stats'; deviceId: string; deviceName: string; sessionId: string; stats: MicStats }
  | {
      type: 'ended'; deviceId: string; deviceName: string; sessionId: string
      reason: string; partial: boolean; stats: MicStats
    }

export interface CompanionAdminState {
  enabled: boolean
  host: string | null
  port: number
  fingerprint: string
  desktopName: string
  lanAddresses: string[]
  pairing: { code: string; qrPayload: string; expiresAt: number } | null
  pending: PublicPendingRequest[]
  devices: PublicDevice[]
  /** desktop-owned pad banks (Milestone 5); sample paths never leave main */
  banks: AdminBank[]
  padRecording: boolean
  padQuantize: boolean
  /** phone-microphone sources, active and most recent (Milestone 6) */
  micSources: CompanionMicSource[]
  error: string | null
}

export interface CompanionPublicState {
  enabled: boolean
  connectedDevices: string[]
  /** whether phone pad events are being captured into the song */
  padRecording: boolean
  /** bank labels of connected phones, for the Child Mode indicator */
  phoneBanks: string[]
  /** actively streaming phone microphones (Milestone 6) */
  micSources: CompanionMicSource[]
}

/** A pad command resolved against the desktop-owned banks, sent to the
 *  renderer executor. This internal shape may carry the sample path; the
 *  phone-facing protocol never does. */
export interface ResolvedPadCommand {
  type: 'pad'
  bankId: string
  bankLabel: string
  pad: StoredPad
  velocity: number
  record: boolean
  quantize: boolean
  deviceName: string
}

export type CompanionEngineCommand =
  | Exclude<CompanionCommand, { type: 'pad' }>
  | ResolvedPadCommand

interface PendingRequest {
  id: string
  deviceName: string
  requestedAt: number
  expiresAt: number
  pollSecretHash: string
  status: 'pending' | 'approved' | 'denied'
  /** plaintext token, memory only, handed over exactly once on poll */
  tokenOnce: string | null
  deviceId: string | null
  roles: CompanionRole[] | null
}

interface ActivePairing {
  code: string
  codeHash: string
  secretHash: string
  qrPayload: string
  expiresAt: number
}

export interface CompanionServiceOptions {
  storageDir: string
  desktopName: string
  /** Execute a validated command in the renderer/engine. */
  onCommand: (command: CompanionEngineCommand, device: PublicDevice) => Promise<{ ok: boolean; error?: string }>
  /** Latest studio status reported by the renderer. */
  getStatus: () => CompanionStatus
  /** Ordered phone-mic frames + lifecycle, for the renderer (Milestone 6). */
  onMicEvent?: (event: CompanionMicEvent) => void
  now?: () => number
  /** 0 = ephemeral (tests); default COMPANION_PORT */
  port?: number
}

const MAX_BODY_BYTES = 16 * 1024
const CONNECTED_WINDOW_MS = 20_000

/** Private/LAN IPv4 addresses of this machine, best candidates first. */
export function lanAddresses(): string[] {
  const found: string[] = []
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      found.push(entry.address)
    }
  }
  const rank = (ip: string): number =>
    ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3
  return found.sort((a, b) => rank(a) - rank(b))
}

function parseDevices(text: string): CompanionDevice[] {
  try {
    const parsed = JSON.parse(text) as unknown
    if (!Array.isArray(parsed)) return []
    const devices: CompanionDevice[] = []
    for (const item of parsed) {
      const d = item as Partial<CompanionDevice>
      if (typeof d.id !== 'string' || typeof d.name !== 'string' || typeof d.tokenHash !== 'string') continue
      const roles = parseRoles(d.roles)
      if (!roles) continue
      devices.push({
        id: d.id,
        name: d.name.slice(0, 60),
        roles,
        tokenHash: d.tokenHash,
        createdAt: typeof d.createdAt === 'string' ? d.createdAt : '',
        lastSeenAt: 0,
        ...(typeof d.selectedBankId === 'string' ? { selectedBankId: d.selectedBankId.slice(0, 80) } : {})
      })
    }
    return devices
  } catch {
    return []
  }
}

interface MicSession {
  id: string
  deviceId: string
  deviceName: string
  createdAt: number
  startedAt: number | null
  parser: MicFrameParser
  jitter: JitterBuffer
  req: IncomingMessage | null
  res: ServerResponse | null
  phoneMuted: boolean
  desktopMutedFrames: number
  lastStatsAt: number
  ended: boolean
}

export class CompanionService {
  private server: https.Server | null = null
  private host: string | null = null
  private port: number
  private certificate: CompanionCertificate
  private devices: CompanionDevice[]
  private pending = new Map<string, PendingRequest>()
  private pairing: ActivePairing | null = null
  private throttle = new PairingThrottle()
  private customBanks: StoredBank[]
  private padSettings: PadRecordingSettings
  private lastError: string | null = null
  private micSessions = new Map<string, MicSession>()
  private micDesktopMuted = new Set<string>()
  private micLastSource = new Map<string, CompanionMicSource>()
  private readonly now: () => number

  constructor(private options: CompanionServiceOptions) {
    this.now = options.now ?? Date.now
    this.port = options.port ?? COMPANION_PORT
    this.certificate = this.loadOrCreateCertificate()
    this.devices = this.loadDevices()
    this.customBanks = this.loadCustomBanks()
    this.padSettings = this.loadPadSettings()
  }

  // ── persistence (hashes only, mode 0600) ──────────────────────────────────

  private certFile(): string {
    return join(this.options.storageDir, 'companion-cert.json')
  }
  private devicesFile(): string {
    return join(this.options.storageDir, 'companion-devices.json')
  }

  private loadOrCreateCertificate(): CompanionCertificate {
    try {
      const existing = parseCompanionCertificate(fs.readFileSync(this.certFile(), 'utf-8'))
      if (existing) return existing
    } catch { /* first run */ }
    const created = generateCompanionCertificate()
    fs.mkdirSync(this.options.storageDir, { recursive: true })
    fs.writeFileSync(this.certFile(), JSON.stringify(created, null, 2), { encoding: 'utf-8', mode: 0o600 })
    return created
  }

  private loadDevices(): CompanionDevice[] {
    try {
      return parseDevices(fs.readFileSync(this.devicesFile(), 'utf-8'))
    } catch {
      return []
    }
  }

  private saveDevices(): void {
    fs.mkdirSync(this.options.storageDir, { recursive: true })
    const stored = this.devices.map(({ lastSeenAt: _lastSeenAt, ...rest }) => rest)
    fs.writeFileSync(this.devicesFile(), JSON.stringify(stored, null, 2), { encoding: 'utf-8', mode: 0o600 })
  }

  private banksFile(): string {
    return join(this.options.storageDir, 'companion-banks.json')
  }
  private padSettingsFile(): string {
    return join(this.options.storageDir, 'companion-pad-settings.json')
  }

  private loadCustomBanks(): StoredBank[] {
    try {
      return parseCustomBanks(fs.readFileSync(this.banksFile(), 'utf-8'))
    } catch {
      return []
    }
  }

  private saveCustomBanks(): void {
    fs.mkdirSync(this.options.storageDir, { recursive: true })
    fs.writeFileSync(this.banksFile(), JSON.stringify(this.customBanks, null, 2),
      { encoding: 'utf-8', mode: 0o600 })
  }

  private loadPadSettings(): PadRecordingSettings {
    try {
      return parsePadSettings(fs.readFileSync(this.padSettingsFile(), 'utf-8'))
    } catch {
      return { ...DEFAULT_PAD_SETTINGS }
    }
  }

  private savePadSettings(): void {
    fs.mkdirSync(this.options.storageDir, { recursive: true })
    fs.writeFileSync(this.padSettingsFile(), JSON.stringify(this.padSettings, null, 2),
      { encoding: 'utf-8', mode: 0o600 })
  }

  /** All banks the desktop owns: built-in kits first, then parent banks. */
  allBanks(): StoredBank[] {
    return [...builtinBanks(), ...this.customBanks]
  }

  private sampleExists = (path: string): boolean => {
    try { return fs.statSync(path).isFile() } catch { return false }
  }

  publicBanks(): PublicBank[] {
    return this.allBanks().map((bank) => publicBank(bank, this.sampleExists))
  }

  private bankLabel(bankId: string): string {
    return findBank(this.allBanks(), bankId)?.label ?? bankId
  }

  private selectedBankId(device: CompanionDevice): string {
    return device.selectedBankId && findBank(this.allBanks(), device.selectedBankId)
      ? device.selectedBankId
      : DEFAULT_BANK_ID
  }

  // ── parent pad-bank administration (Milestone 5) ─────────────────────────

  createBank(labelValue: unknown): { ok: boolean; error?: string } {
    const label = parseBankLabel(labelValue)
    if (!label) return { ok: false, error: 'Give the bank a short name.' }
    if (this.customBanks.length >= 24) return { ok: false, error: 'That is enough banks for now.' }
    this.customBanks.push({ id: `bank:${generateId()}`, label, kind: 'custom', pads: [] })
    this.saveCustomBanks()
    return { ok: true }
  }

  deleteBank(bankId: unknown): { ok: boolean; error?: string } {
    if (typeof bankId !== 'string' || bankId.startsWith('builtin:')) {
      return { ok: false, error: 'Built-in banks cannot be deleted.' }
    }
    const before = this.customBanks.length
    this.customBanks = this.customBanks.filter((b) => b.id !== bankId)
    if (this.customBanks.length === before) return { ok: false, error: 'That bank is gone already.' }
    this.saveCustomBanks()
    return { ok: true }
  }

  addSamplePad(bankId: unknown, samplePath: unknown, labelValue: unknown, colorValue: unknown):
    { ok: boolean; error?: string } {
    const bank = typeof bankId === 'string' ? this.customBanks.find((b) => b.id === bankId) : undefined
    if (!bank) return { ok: false, error: 'Choose one of your own banks first (built-in kits are fixed).' }
    if (!isSamplePath(samplePath)) return { ok: false, error: 'That is not an audio sample file.' }
    if (!this.sampleExists(samplePath)) return { ok: false, error: 'That sample file was not found on this computer.' }
    if (bank.pads.length >= 24) return { ok: false, error: 'That bank is full (24 pads).' }
    const fileName = samplePath.split(/[\\/]/).pop() ?? samplePath
    const label = parseBankLabel(labelValue) ?? parseBankLabel(fileName.replace(/\.[^.]+$/, '')) ?? 'Sample'
    bank.pads.push({
      id: `pad:${generateId()}`,
      label,
      color: parsePadColor(colorValue, bank.pads.length),
      kind: 'sample',
      samplePath,
      sampleName: fileName.slice(0, 120)
    })
    this.saveCustomBanks()
    return { ok: true }
  }

  removePad(bankId: unknown, padId: unknown): { ok: boolean; error?: string } {
    const bank = typeof bankId === 'string' ? this.customBanks.find((b) => b.id === bankId) : undefined
    if (!bank || typeof padId !== 'string') return { ok: false, error: 'That pad is gone already.' }
    const before = bank.pads.length
    bank.pads = bank.pads.filter((pad) => pad.id !== padId)
    if (bank.pads.length === before) return { ok: false, error: 'That pad is gone already.' }
    this.saveCustomBanks()
    return { ok: true }
  }

  setPadRecording(recording: unknown, quantize: unknown): { ok: boolean; error?: string } {
    if (typeof recording !== 'boolean' || typeof quantize !== 'boolean') {
      return { ok: false, error: 'Invalid request.' }
    }
    this.padSettings = { recordingEnabled: recording, quantize }
    this.savePadSettings()
    return { ok: true }
  }


  // ── phone microphone (Milestone 6, spec §6.5) ────────────────────────────
  // One HTTPS POST streams framed mono 48 kHz PCM16 (companion-mic.ts)
  // over the same pinned-TLS service. Only the microphone role may stream;
  // the jitter buffer in main reorders/conceals and forwards ordered
  // frames to the renderer, which owns monitoring and recording.

  private micFormat() {
    return {
      sampleRate: MIC_SAMPLE_RATE, channels: MIC_CHANNELS,
      encoding: MIC_ENCODING, frameMs: MIC_FRAME_MS
    }
  }

  private micSourceOf(session: MicSession): CompanionMicSource {
    return {
      deviceId: session.deviceId,
      deviceName: session.deviceName,
      streaming: session.startedAt !== null && !session.ended,
      phoneMuted: session.phoneMuted,
      desktopMuted: this.micDesktopMuted.has(session.deviceId),
      startedAt: session.startedAt,
      format: this.micFormat(),
      stats: session.jitter.stats(),
      lastEndedPartial: false
    }
  }

  micSources(): CompanionMicSource[] {
    const active = [...this.micSessions.values()]
      .filter((s) => s.startedAt !== null && !s.ended)
      .map((s) => this.micSourceOf(s))
    const activeIds = new Set(active.map((s) => s.deviceId))
    const recent = [...this.micLastSource.values()].filter((s) => !activeIds.has(s.deviceId))
    return [...active, ...recent]
  }

  private emitMic(event: CompanionMicEvent): void {
    try { this.options.onMicEvent?.(event) } catch { /* renderer gone */ }
  }

  /** Parent desktop-side mute: frames are counted and dropped in main,
   *  so nothing is monitored or recorded while muted here. */
  setMicDesktopMuted(deviceId: unknown, muted: unknown): { ok: boolean; error?: string } {
    if (typeof deviceId !== 'string' || typeof muted !== 'boolean') {
      return { ok: false, error: 'Invalid request.' }
    }
    if (muted) this.micDesktopMuted.add(deviceId)
    else this.micDesktopMuted.delete(deviceId)
    return { ok: true }
  }

  /** Parent stops a phone's mic stream; a partial take is kept renderer-side. */
  stopMicStream(deviceId: unknown): { ok: boolean } {
    if (typeof deviceId !== 'string') return { ok: false }
    for (const session of [...this.micSessions.values()]) {
      if (session.deviceId === deviceId) this.endMicSession(session, 'desktop-stopped', true)
    }
    return { ok: true }
  }

  private endMicSession(session: MicSession, reason: string, partial: boolean, destroyReq = true): MicStats {
    if (session.ended) return session.jitter.stats()
    session.ended = true
    this.micSessions.delete(session.id)
    const stats = session.jitter.stats()
    if (session.startedAt !== null) {
      // flush what the jitter buffer still holds so the tail is not lost
      for (const frame of session.jitter.flush(this.now())) {
        this.forwardMicFrame(session, frame, session.jitter.stats())
      }
      const finalStats = session.jitter.stats()
      this.micLastSource.set(session.deviceId, {
        ...this.micSourceOf(session), streaming: false,
        stats: finalStats, lastEndedPartial: partial
      })
      this.emitMic({
        type: 'ended', deviceId: session.deviceId, deviceName: session.deviceName,
        sessionId: session.id, reason, partial, stats: finalStats
      })
      if (destroyReq) session.req?.destroy()
      return finalStats
    }
    return stats
  }

  private forwardMicFrame(
    session: MicSession,
    frame: { seq: number; pcm: Buffer; muted: boolean; concealed: boolean; levelPeak: number; levelRms: number },
    stats: MicStats
  ): void {
    if (this.micDesktopMuted.has(session.deviceId)) {
      session.desktopMutedFrames++
      return
    }
    this.emitMic({
      type: 'frame', deviceId: session.deviceId, deviceName: session.deviceName,
      sessionId: session.id, seq: frame.seq, pcmBase64: frame.pcm.toString('base64'),
      muted: frame.muted, concealed: frame.concealed,
      levelPeak: frame.levelPeak, levelRms: frame.levelRms, stats
    })
  }

  // ── lifecycle ─────────────────────────────────────────────────────────────

  get enabled(): boolean {
    return this.server !== null
  }

  /**
   * Start listening on one LAN address (the first private IPv4 by default,
   * or 127.0.0.1 when the machine has no LAN — then no phone can reach it
   * and the state says so through `lanAddresses`).
   */
  async start(preferredHost?: string): Promise<{ ok: boolean; error?: string }> {
    if (this.server) return { ok: true }
    const addresses = lanAddresses()
    const host = preferredHost ?? addresses[0] ?? '127.0.0.1'
    if (host !== '127.0.0.1' && !addresses.includes(host)) {
      return { ok: false, error: 'That network address is not available on this computer.' }
    }
    const server = https.createServer(
      { cert: this.certificate.certPem, key: this.certificate.keyPem, minVersion: 'TLSv1.2' },
      (req, res) => void this.handle(req, res)
    )
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(this.port, host, () => {
          server.removeListener('error', reject)
          resolve()
        })
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.lastError = message.includes('EADDRINUSE')
        ? `Port ${this.port} is already in use on this computer.`
        : 'The phone connection could not be started.'
      return { ok: false, error: this.lastError }
    }
    const address = server.address()
    if (address && typeof address === 'object') this.port = address.port
    this.server = server
    this.host = host
    this.lastError = null
    return { ok: true }
  }

  async stop(): Promise<void> {
    for (const session of [...this.micSessions.values()]) {
      this.endMicSession(session, 'service-off', session.startedAt !== null)
    }
    const server = this.server
    this.server = null
    this.host = null
    this.pairing = null
    this.pending.clear()
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      // do not hang shutdown on a phone holding a keep-alive socket
      setTimeout(resolve, 1000).unref()
    })
  }

  // ── parent-side administration ────────────────────────────────────────────

  /** Open a fresh 5-minute pairing window; replaces any previous code. */
  newPairingCode(): { ok: boolean; error?: string } {
    if (!this.server || !this.host) return { ok: false, error: 'Turn on the phone connection first.' }
    const code = generatePairingCode()
    const secret = generatePairingSecret()
    const expiresAt = this.now() + PAIRING_CODE_TTL_MS
    this.pairing = {
      code,
      codeHash: hashSecret(code),
      secretHash: hashSecret(secret),
      qrPayload: encodeQrPayload({
        v: COMPANION_PROTOCOL_VERSION,
        host: this.host,
        port: this.port,
        code,
        secret,
        fp: this.certificate.fingerprint,
        desktop: this.options.desktopName
      }),
      expiresAt
    }
    return { ok: true }
  }

  approve(requestId: unknown, rolesValue: unknown): { ok: boolean; error?: string } {
    const roles = parseRoles(rolesValue)
    if (!roles) return { ok: false, error: 'Choose at least one role for this phone.' }
    const request = typeof requestId === 'string' ? this.pending.get(requestId) : undefined
    if (!request || request.status !== 'pending') return { ok: false, error: 'That pairing request is no longer waiting.' }
    if (this.now() > request.expiresAt) {
      this.pending.delete(request.id)
      return { ok: false, error: 'That pairing request has expired. Ask the phone to try again.' }
    }
    const token = generateDeviceToken()
    const device: CompanionDevice = {
      id: generateId(),
      name: request.deviceName,
      roles,
      tokenHash: hashSecret(token),
      createdAt: new Date(this.now()).toISOString(),
      lastSeenAt: 0
    }
    this.devices.push(device)
    this.saveDevices()
    request.status = 'approved'
    request.tokenOnce = token
    request.deviceId = device.id
    request.roles = roles
    // give the phone a minute to collect its token
    request.expiresAt = Math.max(request.expiresAt, this.now() + 60_000)
    return { ok: true }
  }

  deny(requestId: unknown): { ok: boolean } {
    const request = typeof requestId === 'string' ? this.pending.get(requestId) : undefined
    if (request && request.status === 'pending') {
      request.status = 'denied'
      request.expiresAt = Math.max(request.expiresAt, this.now() + 30_000)
    }
    return { ok: true }
  }

  /** One-tap revoke: the device and its token stop working immediately. */
  revoke(deviceId: unknown): { ok: boolean } {
    if (typeof deviceId !== 'string') return { ok: false }
    for (const session of [...this.micSessions.values()]) {
      if (session.deviceId === deviceId) this.endMicSession(session, 'revoked', true)
    }
    this.micDesktopMuted.delete(deviceId)
    const before = this.devices.length
    this.devices = this.devices.filter((d) => d.id !== deviceId)
    if (this.devices.length !== before) this.saveDevices()
    return { ok: true }
  }

  adminState(): CompanionAdminState {
    this.pruneExpired()
    const now = this.now()
    return {
      enabled: this.enabled,
      host: this.host,
      port: this.port,
      fingerprint: this.certificate.fingerprint,
      desktopName: this.options.desktopName,
      lanAddresses: lanAddresses(),
      pairing: this.pairing && now <= this.pairing.expiresAt
        ? { code: this.pairing.code, qrPayload: this.pairing.qrPayload, expiresAt: this.pairing.expiresAt }
        : null,
      pending: [...this.pending.values()]
        .filter((r) => r.status === 'pending')
        .map((r) => ({ id: r.id, deviceName: r.deviceName, requestedAt: r.requestedAt, expiresAt: r.expiresAt })),
      devices: this.devices.map((d) => this.publicDevice(d)),
      banks: this.allBanks().map((bank) => adminBank(bank, this.sampleExists)),
      padRecording: this.padSettings.recordingEnabled,
      padQuantize: this.padSettings.quantize,
      micSources: this.micSources(),
      error: this.lastError
    }
  }

  publicState(): CompanionPublicState {
    const now = this.now()
    const connected = this.devices.filter(
      (d) => now - d.lastSeenAt < CONNECTED_WINDOW_MS && d.lastSeenAt > 0)
    return {
      enabled: this.enabled,
      connectedDevices: connected.map((d) => d.name),
      padRecording: this.padSettings.recordingEnabled,
      phoneBanks: connected.map((d) => this.bankLabel(this.selectedBankId(d))),
      micSources: this.micSources().filter((s) => s.streaming)
    }
  }

  private publicDevice(device: CompanionDevice): PublicDevice {
    return {
      id: device.id,
      name: device.name,
      roles: device.roles,
      createdAt: device.createdAt,
      connected: device.lastSeenAt > 0 && this.now() - device.lastSeenAt < CONNECTED_WINDOW_MS,
      lastSeenAt: device.lastSeenAt,
      selectedBankId: this.selectedBankId(device),
      selectedBankLabel: this.bankLabel(this.selectedBankId(device))
    }
  }

  private pruneExpired(): void {
    const now = this.now()
    // an expired pairing code is kept (hidden from adminState) so a late
    // phone still gets an honest "expired" answer instead of "no code open"
    for (const [id, request] of this.pending) {
      if (now > request.expiresAt) this.pending.delete(id)
    }
  }

  // ── phone-facing HTTPS API ────────────────────────────────────────────────

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body: unknown): void => {
      const text = JSON.stringify(body)
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(text),
        'Cache-Control': 'no-store'
      })
      res.end(text)
    }
    try {
      const url = new URL(req.url ?? '/', 'https://companion.local')
      const remote = req.socket.remoteAddress ?? 'unknown'
      if (req.method === 'GET' && url.pathname === '/v1/info') {
        send(200, { app: 'scarlix-music-studio', protocol: COMPANION_PROTOCOL_VERSION })
        return
      }
      if (req.method === 'POST' && url.pathname === '/v1/pair') {
        const body = await this.readJson(req)
        this.handlePair(body, remote, send)
        return
      }
      const pollMatch = /^\/v1\/pair\/([A-Za-z0-9_-]+)$/.exec(url.pathname)
      if (req.method === 'GET' && pollMatch) {
        this.handlePairPoll(pollMatch[1], req.headers['x-poll-secret'], send)
        return
      }
      if (req.method === 'GET' && url.pathname === '/v1/status') {
        const device = this.authenticate(req)
        if (!device) return send(401, { error: 'This phone is not paired with the studio.' })
        send(200, {
          status: this.options.getStatus(),
          roles: device.roles,
          deviceName: device.name,
          selectedBankId: this.selectedBankId(device),
          selectedBankLabel: this.bankLabel(this.selectedBankId(device)),
          padRecording: this.padSettings.recordingEnabled,
          padQuantize: this.padSettings.quantize,
          mic: (() => {
            const source = this.micSources().find((s) => s.deviceId === device.id)
            return {
              streaming: source?.streaming ?? false,
              phoneMuted: source?.phoneMuted ?? false,
              desktopMuted: this.micDesktopMuted.has(device.id),
              recording: this.options.getStatus().micRecording === true,
              armed: this.options.getStatus().armed,
              quality: source?.stats?.quality ?? 'silent',
              warning: source?.stats?.warning ?? null,
              bufferedLatencyMs: source?.stats?.bufferedLatencyMs ?? MIC_JITTER_TARGET_MS + MIC_FRAME_MS
            }
          })()
        })
        return
      }
      if (req.method === 'GET' && url.pathname === '/v1/banks') {
        const device = this.authenticate(req)
        if (!device) return send(401, { error: 'This phone is not paired with the studio.' })
        if (!device.roles.includes('sample-player')) {
          return send(403, { error: 'This phone does not have the Sound Pads role.' })
        }
        send(200, {
          banks: this.publicBanks(),
          selectedBankId: this.selectedBankId(device),
          padRecording: this.padSettings.recordingEnabled,
          padQuantize: this.padSettings.quantize
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/v1/bank') {
        const device = this.authenticate(req)
        if (!device) return send(401, { error: 'This phone is not paired with the studio.' })
        if (!device.roles.includes('sample-player')) {
          return send(403, { error: 'This phone does not have the Sound Pads role.' })
        }
        const selection = parseBankSelection(await this.readJson(req))
        if (!selection) return send(400, { error: 'Unknown or invalid bank selection.' })
        const bank = findBank(this.allBanks(), selection.bankId)
        if (!bank) return send(404, { error: 'That pad bank does not exist on the studio.' })
        device.selectedBankId = bank.id
        this.saveDevices()
        send(200, {
          ok: true,
          selectedBankId: bank.id,
          selectedBankLabel: bank.label,
          padRecording: this.padSettings.recordingEnabled,
          padQuantize: this.padSettings.quantize
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/v1/mic/start') {
        const device = this.authenticate(req)
        if (!device) return send(401, { error: 'This phone is not paired with the studio.' })
        if (!device.roles.includes('microphone')) {
          return send(403, { error: 'This phone does not have the Microphone role.' })
        }
        const format = parseMicStart(await this.readJson(req))
        if (!format) {
          return send(400, {
            error: `Unsupported microphone format. The studio accepts mono ${MIC_SAMPLE_RATE} Hz PCM16 in ${MIC_FRAME_MS} ms frames.`
          })
        }
        for (const session of this.micSessions.values()) {
          if (session.deviceId === device.id && session.startedAt !== null && !session.ended) {
            return send(409, { error: 'This phone is already streaming its microphone.' })
          }
        }
        // replace any stale pending session for this device
        for (const session of [...this.micSessions.values()]) {
          if (session.deviceId === device.id) this.micSessions.delete(session.id)
        }
        const session: MicSession = {
          id: generateId(), deviceId: device.id, deviceName: device.name,
          createdAt: this.now(), startedAt: null,
          parser: new MicFrameParser(), jitter: new JitterBuffer(),
          req: null, res: null, phoneMuted: false, desktopMutedFrames: 0,
          lastStatsAt: 0, ended: false
        }
        this.micSessions.set(session.id, session)
        send(200, {
          ok: true, sessionId: session.id, format,
          jitterBufferMs: MIC_JITTER_TARGET_MS,
          desktopMuted: this.micDesktopMuted.has(device.id)
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/v1/mic/stop') {
        const device = this.authenticate(req)
        if (!device) return send(401, { error: 'This phone is not paired with the studio.' })
        if (!device.roles.includes('microphone')) {
          return send(403, { error: 'This phone does not have the Microphone role.' })
        }
        const stop = parseMicStop(await this.readJson(req))
        if (!stop) return send(400, { error: 'Invalid microphone stop request.' })
        const session = this.micSessions.get(stop.sessionId)
        if (!session || session.deviceId !== device.id) {
          return send(404, { error: 'That microphone session is not running.' })
        }
        const stats = this.endMicSession(session, 'phone-stopped', false)
        send(200, { ok: true, stats })
        return
      }
      if (req.method === 'POST' && url.pathname === '/v1/mic/stream') {
        const device = this.authenticate(req)
        if (!device) return send(401, { error: 'This phone is not paired with the studio.' })
        if (!device.roles.includes('microphone')) {
          return send(403, { error: 'This phone does not have the Microphone role.' })
        }
        const sessionId = url.searchParams.get('session') ?? ''
        const session = this.micSessions.get(sessionId)
        if (!session || session.deviceId !== device.id || session.startedAt !== null || session.ended) {
          return send(404, { error: 'That microphone session is not waiting. Start again.' })
        }
        if (this.now() - session.createdAt > 30_000) {
          this.micSessions.delete(session.id)
          return send(410, { error: 'That microphone session expired. Start again.' })
        }
        const contentType = String(req.headers['content-type'] ?? '')
        if (!contentType.startsWith('application/vnd.scarlix.pcm')) {
          return send(400, { error: 'Microphone audio must be framed PCM (application/vnd.scarlix.pcm).' })
        }
        session.startedAt = this.now()
        session.req = req
        session.res = res
        device.lastSeenAt = this.now()
        this.emitMic({
          type: 'started', deviceId: device.id, deviceName: device.name, sessionId: session.id
        })
        await new Promise<void>((resolve) => {
          let settled = false
          const finish = (reason: string, partial: boolean, status: number, error?: string): void => {
            if (settled) return
            settled = true
            const stats = this.endMicSession(session, reason, partial, false)
            if (!res.headersSent && !res.destroyed) {
              send(status, { ok: status < 400, ...(error ? { error } : {}), partial, stats })
            }
            // after the answer is on the wire, cut any still-open upload
            if (status >= 400) req.destroy()
            resolve()
          }
          req.on('data', (chunk: Buffer) => {
            if (settled) return
            device.lastSeenAt = this.now()
            if (session.startedAt !== null && this.now() - session.startedAt > MIC_MAX_STREAM_MS) {
              finish('too-long', true, 413, 'Microphone stream reached the 30 minute limit and was stopped; the take so far was kept.')
              return
            }
            try {
              for (const frame of session.parser.push(chunk)) {
                session.phoneMuted = frame.muted
                for (const released of session.jitter.push(frame, this.now())) {
                  this.forwardMicFrame(session, released, session.jitter.stats())
                }
              }
              if (this.now() - session.lastStatsAt >= 250) {
                session.lastStatsAt = this.now()
                this.emitMic({
                  type: 'stats', deviceId: device.id, deviceName: device.name,
                  sessionId: session.id, stats: session.jitter.stats()
                })
              }
            } catch (error) {
              const message = error instanceof MicFrameError ? error.message : 'bad audio stream'
              finish('bad-frame', true, 400, `Microphone audio was refused: ${message}.`)
            }
          })
          req.on('end', () => {
            if (session.parser.pendingBytes > 0) {
              finish('truncated', true, 400, 'Microphone audio ended mid-frame; the partial take was kept.')
            } else {
              finish('phone-stopped', false, 200)
            }
          })
          req.on('aborted', () => finish('disconnect', true, 200))
          req.on('error', () => finish('disconnect', true, 200))
          res.on('close', () => {
            if (!settled && !res.writableEnded) finish('disconnect', true, 200)
          })
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/v1/command') {
        const device = this.authenticate(req)
        if (!device) return send(401, { error: 'This phone is not paired with the studio.' })
        const command = parseCommand(await this.readJson(req))
        if (!command) return send(400, { error: 'Unknown or invalid command.' })
        if (!device.roles.includes(roleForCommand(command))) {
          return send(403, { error: 'This phone does not have permission for that.' })
        }
        let engineCommand: CompanionEngineCommand
        if (command.type !== 'pad') {
          engineCommand = command
        } else {
          const bankId = command.bankId ?? this.selectedBankId(device)
          const bank = findBank(this.allBanks(), bankId)
          if (!bank) return send(404, { error: 'That pad bank does not exist on the studio.' })
          const pad = findPad(bank, command.padId)
          if (!pad) return send(404, { error: 'That pad does not exist in this bank.' })
          if (pad.kind === 'sample' && (!pad.samplePath || !this.sampleExists(pad.samplePath))) {
            return send(409, { error: `The sample for “${pad.label}” is missing on the studio computer.` })
          }
          engineCommand = {
            type: 'pad',
            bankId: bank.id,
            bankLabel: bank.label,
            pad,
            velocity: command.velocity ?? 115,
            record: this.padSettings.recordingEnabled,
            quantize: this.padSettings.quantize,
            deviceName: device.name
          }
        }
        const result = await this.options.onCommand(engineCommand, this.publicDevice(device))
        send(result.ok ? 200 : 409, {
          ok: result.ok,
          ...(result.error ? { error: result.error } : {}),
          status: this.options.getStatus(),
          selectedBankId: this.selectedBankId(device),
          padRecording: this.padSettings.recordingEnabled,
          padQuantize: this.padSettings.quantize
        })
        return
      }
      send(404, { error: 'Not found.' })
    } catch {
      if (!res.headersSent) send(400, { error: 'Bad request.' })
    }
  }

  private readJson(req: IncomingMessage): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      let size = 0
      req.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_BODY_BYTES) {
          reject(new Error('body too large'))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          reject(new Error('invalid json'))
        }
      })
      req.on('error', reject)
    })
  }

  private handlePair(
    body: unknown,
    remote: string,
    send: (status: number, body: unknown) => void
  ): void {
    const now = this.now()
    for (const key of [remote, 'global']) {
      const lockedMs = this.throttle.lockedForMs(key, now)
      if (lockedMs > 0) {
        send(429, { error: 'Too many pairing attempts. Wait a moment and try again.', retryAfterMs: lockedMs })
        return
      }
    }
    const fail = (status: number, error: string): void => {
      this.throttle.recordFailure(remote, now)
      this.throttle.recordFailure('global', now)
      send(status, { error })
    }
    if (typeof body !== 'object' || body === null) return fail(400, 'Bad pairing request.')
    const request = body as Record<string, unknown>
    const deviceName = parseDeviceName(request.deviceName)
    if (!deviceName) return fail(400, 'The phone needs a name.')
    if (!this.pairing) return fail(401, 'No pairing code is open on the studio. Ask a parent to show one.')
    if (now > this.pairing.expiresAt) {
      this.pairing = null
      return fail(410, 'That pairing code has expired. Ask a parent for a new one.')
    }
    // QR path proves the high-entropy secret; typed path proves the short
    // code. Either way the parent still approves on the desktop.
    const secretOk = typeof request.secret === 'string' && secretMatchesHash(request.secret, this.pairing.secretHash)
    const codeOk = isPairingCodeFormat(request.code) && secretMatchesHash(request.code, this.pairing.codeHash)
    if (!secretOk && !codeOk) return fail(401, 'That pairing code is not right.')
    this.throttle.recordSuccess(remote)
    // single use: the code/secret die the moment a request is created, so a
    // replayed code can never pair a second device
    this.pairing = null
    const pollSecret = generateDeviceToken()
    const pending: PendingRequest = {
      id: generateId(),
      deviceName,
      requestedAt: now,
      expiresAt: now + PAIRING_REQUEST_TTL_MS,
      pollSecretHash: hashSecret(pollSecret),
      status: 'pending',
      tokenOnce: null,
      deviceId: null,
      roles: null
    }
    this.pending.set(pending.id, pending)
    send(202, {
      requestId: pending.id,
      pollSecret,
      desktopName: this.options.desktopName,
      fingerprint: this.certificate.fingerprint,
      expiresAt: pending.expiresAt
    })
  }

  private handlePairPoll(
    requestId: string,
    pollSecret: string | string[] | undefined,
    send: (status: number, body: unknown) => void
  ): void {
    const request = this.pending.get(requestId)
    if (!request || typeof pollSecret !== 'string' || !secretMatchesHash(pollSecret, request.pollSecretHash)) {
      send(404, { error: 'That pairing request is not waiting.' })
      return
    }
    if (this.now() > request.expiresAt) {
      this.pending.delete(requestId)
      send(410, { status: 'expired', error: 'That pairing request has expired.' })
      return
    }
    if (request.status === 'pending') {
      send(200, { status: 'pending', desktopName: this.options.desktopName })
      return
    }
    // approved or denied: answer once, then forget the request (and with it
    // the only plaintext copy of the device token)
    this.pending.delete(requestId)
    if (request.status === 'denied') {
      send(200, { status: 'denied', error: 'A parent did not approve this phone.' })
      return
    }
    send(200, {
      status: 'approved',
      token: request.tokenOnce,
      deviceId: request.deviceId,
      roles: request.roles,
      desktopName: this.options.desktopName,
      fingerprint: this.certificate.fingerprint
    })
  }

  private authenticate(req: IncomingMessage): CompanionDevice | null {
    const header = req.headers.authorization
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null
    const token = header.slice('Bearer '.length)
    if (!isDeviceTokenFormat(token)) return null
    const device = this.devices.find((d) => secretMatchesHash(token, d.tokenHash))
    if (!device) return null
    device.lastSeenAt = this.now()
    return device
  }
}

export { UNKNOWN_STATUS }
