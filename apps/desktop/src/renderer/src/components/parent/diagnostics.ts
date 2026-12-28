// ScarLiX Milestone 3: Parent Mode diagnostics (spec §2.2/§12).
// Pure report building + secret redaction, unit-tested. Diagnostics are
// Parent-only, stay on this computer, and must never carry API keys or
// tokens — neither on screen nor in a copied/saved report. Log tails from
// the main process pass through redactSecrets before they are shown.
import { redactPaths } from '../../lib/issueReport'
import { tr, trf } from '../../i18n/tr'

/** upstream baseline this derivative is built on (docs/UPSTREAM_AUDIT.md) */
export const UPSTREAM_BASELINE = 'pierrecinema/ai-music-studio @ 0138eb77877adf341473164fcb3f469d35a8dea1 (desktop v1.0.204, GPL-3.0)'

const REDACTED = '<redacted>'

/**
 * Remove anything that looks like a credential from a text (log tail,
 * report). Covers key/token assignments, Authorization headers and the
 * common provider key shapes. Deliberately conservative: ordinary words
 * like "token" in a sentence survive, values after `=`/`:` do not.
 */
export function redactSecrets(text: string): string {
  return redactPaths(text)
    // Authorization: Bearer/Basic <value>
    .replace(/\b(authorization\s*[:=]\s*)(?:bearer|basic)\s+\S+/gi, `$1${REDACTED}`)
    .replace(/\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, `bearer ${REDACTED}`)
    // name = value / name: value / "name": "value" for credential-ish names
    .replace(
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|id[_-]?token|token|secret|client[_-]?secret|password|passwd|credential|private[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',}\]]+/gi,
      `$1${REDACTED}`
    )
    // provider key shapes (OpenAI/Anthropic, GitHub, AWS, Slack, JWT)
    .replace(/\bsk-(?:ant-)?[A-Za-z0-9_-]{16,}\b/g, REDACTED)
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, REDACTED)
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, REDACTED)
    .replace(/\bAKIA[A-Z0-9]{16}\b/g, REDACTED)
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, REDACTED)
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, REDACTED)
}

export interface DiagnosticsInfo {
  appVersion: string
  generatedAt: string
  platform: string
  userAgent: string
  backend: string
  audio: string[]
  midiDevices: string[]
  projectName: string
  projectPath: string | null
  recentProjects: string[]
  plugins: string
  sampleFolders: string[]
  detailedLogOn: boolean
}

/** The diagnostics summary as plain text; always secret-redacted. */
export function buildDiagnosticsReport(info: DiagnosticsInfo): string {
  const lines = [
    tr('ScarLiX Music Studio — Parent Mode diagnostics'),
    trf('Generated: {value}', { value: info.generatedAt }),
    trf('App version: {value}', { value: info.appVersion }),
    trf('Upstream baseline: {value}', { value: UPSTREAM_BASELINE }),
    trf('Platform: {value}', { value: info.platform }),
    trf('User agent: {value}', { value: info.userAgent }),
    trf('Backend: {value}', { value: info.backend }),
    '',
    tr('Audio:'),
    ...(info.audio.length ? info.audio.map((l) => `  ${l}`) : [tr('  (no audio information)')]),
    '',
    trf('MIDI devices: {value}', { value: info.midiDevices.length ? info.midiDevices.join(', ') : tr('(none connected)') }),
    '',
    trf('Project: {value}', { value: info.projectName }),
    trf('Project file: {value}', { value: info.projectPath ?? tr('(not saved yet)') }),
    info.recentProjects.length ? tr('Recent projects:') : tr('Recent projects: (none)'),
    ...info.recentProjects.map((p) => `  ${p}`),
    '',
    trf('Plugins: {value}', { value: info.plugins }),
    info.sampleFolders.length ? tr('Sample folders:') : tr('Sample folders: (none)'),
    ...info.sampleFolders.map((p) => `  ${p}`),
    '',
    trf('Detailed log: {value}', { value: info.detailedLogOn ? tr('on') : tr('off') }),
    tr('Secrets (API keys, tokens, passwords) are redacted from this report.')
  ]
  return redactSecrets(lines.join('\n'))
}

export type MicPermission = 'granted' | 'denied' | 'prompt' | 'unknown'

export function micPermissionLabel(state: MicPermission): string {
  switch (state) {
    case 'granted': return tr('Microphone permission: allowed')
    case 'denied': return tr('Microphone permission: blocked by the operating system — allow microphone access for desktop apps in the system privacy settings, then test again.')
    case 'prompt': return tr('Microphone permission: not asked yet — it is asked when you start the input test or record.')
    default: return tr('Microphone permission: could not be checked on this system — the input test below shows whether it works.')
  }
}
