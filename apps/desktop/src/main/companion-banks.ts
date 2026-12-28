// Desktop-owned sample-pad banks (Milestone 5, spec §6.4–6.6).
//
// The desktop is the canonical owner of pad banks. A phone only ever sees
// stable IDs, labels, colours and a ready/missing status — never a sample
// file path. Built-in banks are the three Beat Studio drum kits; custom
// banks are created by a parent from the desktop sample library and stored
// in userData/companion-banks.json. Trigger events travel phone → desktop
// and the desktop plays the sound locally; samples are never streamed
// from the phone.

export type PadKit = 'drums' | 'kit808' | 'kit909'
export type PadKind = 'drum' | 'sample'

export interface StoredPad {
  id: string
  label: string
  color: string
  kind: PadKind
  /** drum pads: which built-in kit and General MIDI pitch plays */
  kit?: PadKit
  pitch?: number
  /** sample pads: desktop-local file (never sent to the phone) */
  samplePath?: string
  sampleName?: string
}

export interface StoredBank {
  id: string
  label: string
  kind: 'builtin' | 'custom'
  pads: StoredPad[]
}

export interface PublicPad {
  id: string
  label: string
  color: string
  kind: PadKind
  status: 'ready' | 'missing'
}

export interface PublicBank {
  id: string
  label: string
  kind: 'builtin' | 'custom'
  pads: PublicPad[]
}

/** Parent-facing bank view: adds the sample name, still no file path. */
export interface AdminBank extends PublicBank {
  pads: Array<PublicPad & { sampleName?: string }>
}

export interface PadRecordingSettings {
  /** capture phone pad events into the project */
  recordingEnabled: boolean
  /** snap captured events to the nearest sixteenth note */
  quantize: boolean
}

export const DEFAULT_PAD_SETTINGS: PadRecordingSettings = {
  recordingEnabled: false,
  quantize: true
}

export const PAD_COLORS = [
  '#e11d48', '#f59e0b', '#10b981', '#0ea5e9', '#8b5cf6', '#ec4899',
  '#84cc16', '#f97316', '#06b6d4', '#a855f7', '#22c55e', '#ef4444'
]

const DRUM_PADS: Array<{ id: string; label: string; pitch: number }> = [
  { id: 'kick', label: 'Kick', pitch: 36 },
  { id: 'snare', label: 'Snare', pitch: 38 },
  { id: 'clap', label: 'Clap', pitch: 39 },
  { id: 'hat', label: 'Hi-hat', pitch: 42 },
  { id: 'open-hat', label: 'Open hat', pitch: 46 },
  { id: 'crash', label: 'Crash', pitch: 49 }
]

const BUILTIN_BANKS: Array<{ id: string; label: string; kit: PadKit }> = [
  { id: 'builtin:drums', label: 'Drum Kit', kit: 'drums' },
  { id: 'builtin:kit808', label: '808 Kit', kit: 'kit808' },
  { id: 'builtin:kit909', label: '909 Kit', kit: 'kit909' }
]

export const DEFAULT_BANK_ID = BUILTIN_BANKS[0].id

/** The built-in banks, freshly built (callers may not mutate shared state). */
export function builtinBanks(): StoredBank[] {
  return BUILTIN_BANKS.map((bank) => ({
    id: bank.id,
    label: bank.label,
    kind: 'builtin' as const,
    pads: DRUM_PADS.map((pad, i) => ({
      id: `${bank.id}:${pad.id}`,
      label: pad.label,
      color: PAD_COLORS[i % PAD_COLORS.length],
      kind: 'drum' as const,
      kit: bank.kit,
      pitch: pad.pitch
    }))
  }))
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,79}$/
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/
const SAMPLE_EXTENSIONS = ['.wav', '.mp3', '.ogg', '.flac', '.aif', '.aiff', '.m4a']

export const isBankOrPadId = (value: unknown): value is string =>
  typeof value === 'string' && ID_PATTERN.test(value)

export function parseBankLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const label = value.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  return label.length >= 1 && label.length <= 40 ? label : null
}

export function parsePadColor(value: unknown, fallbackIndex = 0): string {
  return typeof value === 'string' && COLOR_PATTERN.test(value)
    ? value.toLowerCase()
    : PAD_COLORS[Math.abs(fallbackIndex) % PAD_COLORS.length]
}

export function isSamplePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1000) return false
  if (value.includes('\u0000')) return false
  const lower = value.toLowerCase()
  return SAMPLE_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

function parseStoredPad(value: unknown): StoredPad | null {
  if (typeof value !== 'object' || value === null) return null
  const p = value as Record<string, unknown>
  const label = parseBankLabel(p.label)
  if (!isBankOrPadId(p.id) || !label) return null
  const color = parsePadColor(p.color)
  if (p.kind === 'drum') {
    if (p.kit !== 'drums' && p.kit !== 'kit808' && p.kit !== 'kit909') return null
    if (typeof p.pitch !== 'number' || !Number.isInteger(p.pitch) || p.pitch < 0 || p.pitch > 127) return null
    return { id: p.id, label, color, kind: 'drum', kit: p.kit, pitch: p.pitch }
  }
  if (p.kind === 'sample') {
    if (!isSamplePath(p.samplePath)) return null
    const sampleName = typeof p.sampleName === 'string' ? p.sampleName.slice(0, 120) : label
    return { id: p.id, label, color, kind: 'sample', samplePath: p.samplePath, sampleName }
  }
  return null
}

/** Defensive parse of the custom banks file; built-ins are never stored. */
export function parseCustomBanks(text: string): StoredBank[] {
  try {
    const parsed = JSON.parse(text) as unknown
    if (!Array.isArray(parsed)) return []
    const banks: StoredBank[] = []
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) continue
      const b = item as Record<string, unknown>
      const label = parseBankLabel(b.label)
      if (!isBankOrPadId(b.id) || b.id.startsWith('builtin:') || !label || !Array.isArray(b.pads)) continue
      const pads = b.pads.map(parseStoredPad).filter((p): p is StoredPad => p !== null).slice(0, 24)
      banks.push({ id: b.id, label, kind: 'custom', pads })
      if (banks.length >= 24) break
    }
    return banks
  } catch {
    return []
  }
}

export function parsePadSettings(text: string): PadRecordingSettings {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    return {
      recordingEnabled: parsed.recordingEnabled === true,
      quantize: parsed.quantize !== false
    }
  } catch {
    return { ...DEFAULT_PAD_SETTINGS }
  }
}

/**
 * Phone-facing projection. `sampleExists` is injected so this stays pure;
 * a sample whose file is gone is honestly `missing`, never a silent mock.
 */
export function publicBank(bank: StoredBank, sampleExists: (path: string) => boolean): PublicBank {
  return {
    id: bank.id,
    label: bank.label,
    kind: bank.kind,
    pads: bank.pads.map((pad) => ({
      id: pad.id,
      label: pad.label,
      color: pad.color,
      kind: pad.kind,
      status: pad.kind === 'drum' || (pad.samplePath !== undefined && sampleExists(pad.samplePath))
        ? 'ready' as const
        : 'missing' as const
    }))
  }
}

export function adminBank(bank: StoredBank, sampleExists: (path: string) => boolean): AdminBank {
  const pub = publicBank(bank, sampleExists)
  return {
    ...pub,
    pads: pub.pads.map((pad, i) => ({
      ...pad,
      ...(bank.pads[i].sampleName ? { sampleName: bank.pads[i].sampleName } : {})
    }))
  }
}

export function findBank(banks: StoredBank[], bankId: string): StoredBank | undefined {
  return banks.find((b) => b.id === bankId)
}

export function findPad(bank: StoredBank, padId: string): StoredPad | undefined {
  // Legacy M4 clients sent bare drum ids ('kick'); accept them inside the
  // built-in banks so an old paired phone keeps working.
  return bank.pads.find((p) => p.id === padId)
    ?? (bank.kind === 'builtin' ? bank.pads.find((p) => p.id === `${bank.id}:${padId}`) : undefined)
}
