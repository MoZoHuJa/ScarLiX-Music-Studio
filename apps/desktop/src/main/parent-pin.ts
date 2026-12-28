// Parent Mode PIN (ScarLiX Milestone 1). The PIN itself is never stored:
// only a scrypt hash with a random per-install salt, kept by the main
// process in userData. There is no hard-coded/default PIN — the parent
// chooses one on first entry to Parent Mode.
//
// Boundary honesty: this is a local UI gate against casual use by a child
// on the same OS account, not a security boundary against someone who can
// read/write the userData folder or the app files. For a stronger boundary
// use a separate operating-system account (spec §2.2).
import { randomBytes, scryptSync, timingSafeEqual } from 'crypto'

export interface ParentPinRecord {
  algo: 'scrypt'
  salt: string        // base64, random per PIN
  hash: string        // base64 scrypt output
  n: number
  r: number
  p: number
  keyLen: number
  createdAt: string   // ISO timestamp, no secret material
}

const PARAMS = { n: 16384, r: 8, p: 1, keyLen: 32 } as const

/** A parent PIN is 4–8 digits. Anything else is rejected in the main process. */
export function isValidPinFormat(pin: unknown): pin is string {
  return typeof pin === 'string' && /^[0-9]{4,8}$/.test(pin)
}

export function hashPin(pin: string): ParentPinRecord {
  if (!isValidPinFormat(pin)) throw new Error('PIN must be 4-8 digits')
  const salt = randomBytes(16)
  const hash = scryptSync(pin, salt, PARAMS.keyLen, { N: PARAMS.n, r: PARAMS.r, p: PARAMS.p })
  return {
    algo: 'scrypt',
    salt: salt.toString('base64'),
    hash: hash.toString('base64'),
    ...PARAMS,
    createdAt: new Date().toISOString()
  }
}

export function verifyPin(pin: unknown, record: ParentPinRecord | null | undefined): boolean {
  if (!isValidPinFormat(pin) || !record || record.algo !== 'scrypt') return false
  try {
    const salt = Buffer.from(record.salt, 'base64')
    const expected = Buffer.from(record.hash, 'base64')
    if (!salt.length || !expected.length || expected.length !== record.keyLen) return false
    const actual = scryptSync(pin, salt, record.keyLen, { N: record.n, r: record.r, p: record.p })
    return timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

/** Parse a stored record defensively; anything unexpected means "no PIN set". */
export function parsePinRecord(text: string): ParentPinRecord | null {
  try {
    const o = JSON.parse(text) as Partial<ParentPinRecord>
    if (o.algo !== 'scrypt' || typeof o.salt !== 'string' || typeof o.hash !== 'string') return null
    const nums = [o.n, o.r, o.p, o.keyLen]
    if (!nums.every((x) => typeof x === 'number' && Number.isInteger(x) && x > 0 && x <= 2 ** 20)) return null
    return o as ParentPinRecord
  } catch {
    return null
  }
}

/**
 * Failed-attempt throttle for the verify IPC: after `maxFails` wrong PINs
 * in a row, verification is refused until `lockMs` has passed. Pure and
 * clock-injected so it is unit-testable.
 */
export class PinThrottle {
  private fails = 0
  private lockedUntil = 0
  constructor(private maxFails = 5, private lockMs = 30_000) {}

  /** Milliseconds left of the lockout at `now` (0 = verification allowed). */
  lockedForMs(now: number): number {
    return Math.max(0, this.lockedUntil - now)
  }

  recordFailure(now: number): void {
    this.fails += 1
    if (this.fails >= this.maxFails) {
      this.lockedUntil = now + this.lockMs
      this.fails = 0
    }
  }

  recordSuccess(): void {
    this.fails = 0
    this.lockedUntil = 0
  }
}
