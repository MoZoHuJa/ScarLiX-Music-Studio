// Self-signed TLS certificate for the Mobile Companion service (Milestone 4).
//
// Why hand-rolled: the desktop app ships no certificate library and must not
// depend on a system `openssl` binary (absent on a clean Windows 11). Node's
// crypto can generate an EC key pair and sign, but cannot mint an X.509
// certificate, so the DER encoding is built here — a small, fixed-shape
// certificate (EC P-256, SHA-256, serverAuth, SAN localhost/127.0.0.1).
//
// Trust model (spec §6.3): the certificate is generated once per install and
// kept in userData (mode 0600, key included). The phone does not trust it
// because a CA signed it — it pins the SHA-256 fingerprint delivered inside
// the short-lived QR payload. Typing the short code instead cannot pin in
// advance, so the phone shows the fingerprint and the parent's approval on
// the desktop remains the gate; that limitation is documented in
// docs/MOBILE_COMPANION.md.

import { createHash, generateKeyPairSync, randomBytes, sign } from 'crypto'

export interface CompanionCertificate {
  certPem: string
  keyPem: string
  /** SHA-256 of the DER certificate, lowercase hex without colons. */
  fingerprint: string
  createdAt: string
}

// ── minimal DER encoding ────────────────────────────────────────────────────

function derLength(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length])
  const bytes: number[] = []
  let n = length
  while (n > 0) {
    bytes.unshift(n & 0xff)
    n >>= 8
  }
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content])
}

const seq = (...parts: Buffer[]): Buffer => tlv(0x30, Buffer.concat(parts))
const set = (...parts: Buffer[]): Buffer => tlv(0x31, Buffer.concat(parts))
const utf8 = (text: string): Buffer => tlv(0x0c, Buffer.from(text, 'utf8'))
const bitString = (bytes: Buffer): Buffer => tlv(0x03, Buffer.concat([Buffer.from([0]), bytes]))
const octetString = (bytes: Buffer): Buffer => tlv(0x04, bytes)
const explicit = (n: number, content: Buffer): Buffer => tlv(0xa0 + n, content)

function integer(bytes: Buffer): Buffer {
  let body = bytes
  while (body.length > 1 && body[0] === 0 && (body[1] & 0x80) === 0) body = body.subarray(1)
  if (body[0] & 0x80) body = Buffer.concat([Buffer.from([0]), body])
  return tlv(0x02, body)
}

function oid(arcs: number[]): Buffer {
  const out: number[] = [arcs[0] * 40 + arcs[1]]
  for (const arc of arcs.slice(2)) {
    const encoded: number[] = [arc & 0x7f]
    let n = arc >> 7
    while (n > 0) {
      encoded.unshift(0x80 | (n & 0x7f))
      n >>= 7
    }
    out.push(...encoded)
  }
  return tlv(0x06, Buffer.from(out))
}

function utcTime(date: Date): Buffer {
  const p = (n: number): string => String(n).padStart(2, '0')
  const text =
    p(date.getUTCFullYear() % 100) + p(date.getUTCMonth() + 1) + p(date.getUTCDate()) +
    p(date.getUTCHours()) + p(date.getUTCMinutes()) + p(date.getUTCSeconds()) + 'Z'
  return tlv(0x17, Buffer.from(text, 'ascii'))
}

function pem(label: string, der: Buffer): string {
  const body = der.toString('base64').replace(/(.{64})/g, '$1\n').trimEnd()
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`
}

// ecdsa-with-SHA256, parameters absent (RFC 5758)
const ECDSA_SHA256 = seq(oid([1, 2, 840, 10045, 4, 3, 2]))

function name(commonName: string): Buffer {
  return seq(set(seq(oid([2, 5, 4, 3]), utf8(commonName))))
}

function extension(oidArcs: number[], critical: boolean, value: Buffer): Buffer {
  const parts = [oid(oidArcs)]
  if (critical) parts.push(tlv(0x01, Buffer.from([0xff]))) // BOOLEAN TRUE
  parts.push(octetString(value))
  return seq(...parts)
}

function extensions(): Buffer {
  const basicConstraints = extension([2, 5, 29, 19], true, seq()) // CA:FALSE (empty)
  // keyUsage: digitalSignature only (bit 0) -> 0x80 with 7 unused bits
  const keyUsage = extension([2, 5, 29, 15], true, tlv(0x03, Buffer.from([7, 0x80])))
  const extKeyUsage = extension([2, 5, 29, 37], false, seq(oid([1, 3, 6, 1, 5, 5, 7, 3, 1]))) // serverAuth
  const san = extension(
    [2, 5, 29, 17],
    false,
    seq(
      tlv(0x82, Buffer.from('localhost', 'ascii')), // dNSName
      tlv(0x87, Buffer.from([127, 0, 0, 1])) // iPAddress
    )
  )
  return explicit(3, seq(basicConstraints, keyUsage, extKeyUsage, san))
}

/** Generate a fresh self-signed companion certificate (valid ~10 years). */
export function generateCompanionCertificate(now = new Date()): CompanionCertificate {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const spki = publicKey.export({ type: 'spki', format: 'der' }) as Buffer
  const serial = randomBytes(16)
  serial[0] &= 0x7f
  if (serial.every((b) => b === 0)) serial[15] = 1
  const notBefore = new Date(now.getTime() - 24 * 3600_000)
  const notAfter = new Date(now.getTime() + 10 * 365 * 24 * 3600_000)
  const subject = name('ScarLiX Music Studio Companion')
  const tbs = seq(
    explicit(0, integer(Buffer.from([2]))), // version v3
    integer(serial),
    ECDSA_SHA256,
    subject, // issuer = subject (self-signed)
    seq(utcTime(notBefore), utcTime(notAfter)),
    subject,
    spki,
    extensions()
  )
  const signature = sign('sha256', tbs, { key: privateKey, dsaEncoding: 'der' })
  const der = seq(tbs, ECDSA_SHA256, bitString(signature))
  return {
    certPem: pem('CERTIFICATE', der),
    keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    fingerprint: createHash('sha256').update(der).digest('hex'),
    createdAt: now.toISOString()
  }
}

/** Defensive parse of a stored certificate record; null means "regenerate". */
export function parseCompanionCertificate(text: string): CompanionCertificate | null {
  try {
    const o = JSON.parse(text) as Partial<CompanionCertificate>
    if (typeof o.certPem !== 'string' || !o.certPem.includes('BEGIN CERTIFICATE')) return null
    if (typeof o.keyPem !== 'string' || !o.keyPem.includes('BEGIN PRIVATE KEY')) return null
    if (typeof o.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(o.fingerprint)) return null
    return {
      certPem: o.certPem,
      keyPem: o.keyPem,
      fingerprint: o.fingerprint,
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : ''
    }
  } catch {
    return null
  }
}
