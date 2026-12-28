// Minimal QR Code encoder (Milestone 4): byte mode, error-correction level
// M, versions 1–10 — exactly what the Connect Phone pairing payload needs.
// The app ships no QR library, so this implements ISO/IEC 18004 encoding
// directly (Reed–Solomon over GF(256), block interleaving, mask evaluation
// with the standard penalty rules). Correctness is pinned by unit tests
// against reference matrices produced by an independent encoder (segno).
//
// Returns the module matrix (true = dark) without quiet zone; the caller
// renders it with a 4-module margin.

interface VersionInfo {
  /** error-correction codewords per block */
  ecPerBlock: number
  /** [block count, data codewords per block] groups */
  groups: Array<[number, number]>
  remainderBits: number
  alignment: number[]
}

// EC level M table, versions 1–10 (ISO/IEC 18004 Table 9).
const VERSIONS: VersionInfo[] = [
  { ecPerBlock: 10, groups: [[1, 16]], remainderBits: 0, alignment: [] },
  { ecPerBlock: 16, groups: [[1, 28]], remainderBits: 7, alignment: [6, 18] },
  { ecPerBlock: 26, groups: [[1, 44]], remainderBits: 7, alignment: [6, 22] },
  { ecPerBlock: 18, groups: [[2, 32]], remainderBits: 7, alignment: [6, 26] },
  { ecPerBlock: 24, groups: [[2, 43]], remainderBits: 7, alignment: [6, 30] },
  { ecPerBlock: 16, groups: [[4, 27]], remainderBits: 7, alignment: [6, 34] },
  { ecPerBlock: 18, groups: [[4, 31]], remainderBits: 0, alignment: [6, 22, 38] },
  { ecPerBlock: 22, groups: [[2, 38], [2, 39]], remainderBits: 0, alignment: [6, 24, 42] },
  { ecPerBlock: 22, groups: [[3, 36], [2, 37]], remainderBits: 0, alignment: [6, 26, 46] },
  { ecPerBlock: 26, groups: [[4, 43], [1, 44]], remainderBits: 0, alignment: [6, 28, 50] }
]

const dataCapacity = (v: VersionInfo): number =>
  v.groups.reduce((sum, [count, each]) => sum + count * each, 0)

// ── GF(256) arithmetic, primitive polynomial x^8+x^4+x^3+x^2+1 ─────────────

const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]
}
const gfMul = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]])

/** Reed–Solomon error-correction codewords for one data block. */
function reedSolomon(data: number[], ecLength: number): number[] {
  // generator polynomial ∏(x − α^i), i = 0..ecLength−1
  let gen = [1]
  for (let i = 0; i < ecLength; i++) {
    const next = new Array<number>(gen.length + 1).fill(0)
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gfMul(gen[j], GF_EXP[i])
      next[j + 1] ^= gen[j]
    }
    gen = next
  }
  const result = new Array<number>(ecLength).fill(0)
  for (const byte of data) {
    const factor = byte ^ result.shift()!
    result.push(0)
    for (let i = 0; i < ecLength; i++) result[i] ^= gfMul(gen[ecLength - 1 - i], factor)
  }
  return result
}

// ── bitstream ───────────────────────────────────────────────────────────────

class BitBuffer {
  bits: number[] = []
  push(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) this.bits.push((value >>> i) & 1)
  }
  get length(): number {
    return this.bits.length
  }
}

function encodeDataCodewords(bytes: Uint8Array, version: number, info: VersionInfo): number[] {
  const capacity = dataCapacity(info)
  const buffer = new BitBuffer()
  buffer.push(0b0100, 4) // byte mode
  buffer.push(bytes.length, version <= 9 ? 8 : 16)
  for (const byte of bytes) buffer.push(byte, 8)
  const capacityBits = capacity * 8
  buffer.push(0, Math.min(4, capacityBits - buffer.length)) // terminator
  while (buffer.length % 8 !== 0) buffer.push(0, 1)
  const padBytes = [0xec, 0x11]
  for (let i = 0; buffer.length < capacityBits; i++) buffer.push(padBytes[i % 2], 8)
  const codewords: number[] = []
  for (let i = 0; i < buffer.length; i += 8) {
    let byte = 0
    for (let j = 0; j < 8; j++) byte = (byte << 1) | buffer.bits[i + j]
    codewords.push(byte)
  }
  return codewords
}

function interleaveWithEc(data: number[], info: VersionInfo): number[] {
  const blocks: Array<{ data: number[]; ec: number[] }> = []
  let offset = 0
  for (const [count, each] of info.groups) {
    for (let i = 0; i < count; i++) {
      const block = data.slice(offset, offset + each)
      offset += each
      blocks.push({ data: block, ec: reedSolomon(block, info.ecPerBlock) })
    }
  }
  const out: number[] = []
  const maxData = Math.max(...blocks.map((b) => b.data.length))
  for (let i = 0; i < maxData; i++) {
    for (const block of blocks) if (i < block.data.length) out.push(block.data[i])
  }
  for (let i = 0; i < info.ecPerBlock; i++) {
    for (const block of blocks) out.push(block.ec[i])
  }
  return out
}

// ── matrix construction ─────────────────────────────────────────────────────

type Matrix = Array<Array<boolean | null>>

function functionModules(version: number, info: VersionInfo): Matrix {
  const size = version * 4 + 17
  const m: Matrix = Array.from({ length: size }, () => new Array<boolean | null>(size).fill(null))
  const set = (x: number, y: number, dark: boolean): void => {
    if (x >= 0 && x < size && y >= 0 && y < size) m[y][x] = dark
  }
  // timing patterns
  for (let i = 0; i < size; i++) {
    set(i, 6, i % 2 === 0)
    set(6, i, i % 2 === 0)
  }
  // finder patterns with separators
  const finder = (cx: number, cy: number): void => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy))
        set(cx + dx, cy + dy, dist !== 2 && dist !== 4)
      }
    }
  }
  finder(3, 3)
  finder(size - 4, 3)
  finder(3, size - 4)
  // alignment patterns (skip the three that would overlap finders)
  for (const cy of info.alignment) {
    for (const cx of info.alignment) {
      const nearFinder =
        (cx === info.alignment[0] && cy === info.alignment[0]) ||
        (cx === info.alignment[info.alignment.length - 1] && cy === info.alignment[0]) ||
        (cx === info.alignment[0] && cy === info.alignment[info.alignment.length - 1])
      if (nearFinder && info.alignment.length > 1) continue
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
        }
      }
    }
  }
  // reserve format information areas (filled after mask choice)
  for (let i = 0; i < 9; i++) {
    if (m[8][i] === null) m[8][i] = false
    if (m[i][8] === null) m[i][8] = false
  }
  for (let i = 0; i < 8; i++) {
    m[8][size - 1 - i] = false
    m[size - 1 - i][8] = false
  }
  m[size - 8][8] = true // dark module
  // version information areas (versions 7+)
  if (version >= 7) {
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 3; j++) {
        m[i][size - 11 + j] = false
        m[size - 11 + j][i] = false
      }
    }
  }
  return m
}

function placeData(m: Matrix, codewords: number[], remainderBits: number): void {
  const size = m.length
  const bits: number[] = []
  for (const byte of codewords) for (let i = 7; i >= 0; i--) bits.push((byte >>> i) & 1)
  for (let i = 0; i < remainderBits; i++) bits.push(0)
  let bitIndex = 0
  let upward = true
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5 // skip the vertical timing column
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step
      for (const x of [right, right - 1]) {
        if (m[y][x] === null) {
          m[y][x] = bitIndex < bits.length ? bits[bitIndex] === 1 : false
          bitIndex++
        }
      }
    }
    upward = !upward
  }
}

const MASKS: Array<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
]

function applyMask(base: Matrix, isFunction: boolean[][], mask: number): boolean[][] {
  return base.map((row, y) =>
    row.map((cell, x) => {
      const dark = cell === true
      return isFunction[y][x] ? dark : dark !== MASKS[mask](x, y)
    })
  )
}

function formatBits(mask: number): number {
  // EC level M indicator is 0b00; data = indicator(2) + mask(3), BCH(15,5)
  const data = mask
  let rem = data
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  return ((data << 10) | rem) ^ 0x5412
}

function versionBits(version: number): number {
  let rem = version
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
  return (version << 12) | rem
}

function drawFormatAndVersion(m: boolean[][], version: number, mask: number): void {
  const size = m.length
  const format = formatBits(mask)
  const bit = (i: number): boolean => ((format >>> i) & 1) === 1
  // first copy around the top-left finder: bits 14..9 along row 8, bit 8 and
  // 7 at (7,8)/(8,8), bit 6 at (8,7), bits 5..0 up column 8
  for (let i = 0; i <= 5; i++) m[8][i] = bit(14 - i)
  m[8][7] = bit(8)
  m[8][8] = bit(7)
  m[7][8] = bit(6)
  for (let i = 0; i <= 5; i++) m[i][8] = bit(i)
  // second copy: bits 7..0 along row 8 at the top-right, bits 8..14 up
  // column 8 at the bottom-left, with the dark module above them
  for (let i = 0; i < 8; i++) m[8][size - 8 + i] = bit(7 - i)
  for (let i = 0; i < 7; i++) m[size - 7 + i][8] = bit(8 + i)
  m[size - 8][8] = true
  if (version >= 7) {
    const bits = versionBits(version)
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1
      m[Math.floor(i / 3)][size - 11 + (i % 3)] = dark
      m[size - 11 + (i % 3)][Math.floor(i / 3)] = dark
    }
  }
}

// ── mask penalty evaluation (ISO/IEC 18004) ─────────────────────────────────

function penalty(m: boolean[][]): number {
  const size = m.length
  let score = 0
  const lines: boolean[][] = [...m, ...m[0].map((_, x) => m.map((row) => row[x]))]
  for (const line of lines) {
    // rule 1: runs of 5+ same-colour modules
    let run = 1
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) run++
      else {
        if (run >= 5) score += 3 + (run - 5)
        run = 1
      }
    }
    // rule 3: finder-like patterns with a 4-module light guard
    const text = line.map((d) => (d ? '1' : '0')).join('')
    for (const pattern of ['10111010000', '00001011101']) {
      let at = text.indexOf(pattern)
      while (at !== -1) {
        score += 40
        at = text.indexOf(pattern, at + 1)
      }
    }
  }
  // rule 2: 2x2 blocks of the same colour
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3
    }
  }
  // rule 4: proportion of dark modules
  const dark = m.flat().filter(Boolean).length
  const percent = (dark * 100) / (size * size)
  score += Math.floor(Math.abs(percent - 50) / 5) * 10
  return score
}

// ── public API ──────────────────────────────────────────────────────────────

export interface QrMatrix {
  version: number
  mask: number
  size: number
  /** modules[y][x], true = dark, no quiet zone */
  modules: boolean[][]
}

/** Smallest version (1–10, EC-M, byte mode) that fits `byteLength`, or null. */
export function qrVersionFor(byteLength: number): number | null {
  for (let v = 1; v <= VERSIONS.length; v++) {
    const info = VERSIONS[v - 1]
    const headerBits = 4 + (v <= 9 ? 8 : 16)
    if (headerBits + byteLength * 8 <= dataCapacity(info) * 8) return v
  }
  return null
}

/**
 * Encode text as a QR matrix. `mask` is normally chosen by penalty
 * evaluation; tests pass a fixed mask to compare against reference matrices.
 * Throws when the text exceeds version 10 / EC-M byte capacity (213 bytes).
 */
export function encodeQr(text: string, mask?: number): QrMatrix {
  const bytes = new TextEncoder().encode(text)
  const version = qrVersionFor(bytes.length)
  if (version === null) throw new Error('Text is too long for a pairing QR code')
  const info = VERSIONS[version - 1]
  const codewords = interleaveWithEc(encodeDataCodewords(bytes, version, info), info)
  const base = functionModules(version, info)
  const isFunction = base.map((row) => row.map((cell) => cell !== null))
  placeData(base, codewords, info.remainderBits)
  let best: { mask: number; modules: boolean[][]; score: number } | null = null
  const masks = mask === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [mask]
  for (const candidate of masks) {
    const modules = applyMask(base, isFunction, candidate)
    drawFormatAndVersion(modules, version, candidate)
    const score = penalty(modules)
    if (!best || score < best.score) best = { mask: candidate, modules, score }
  }
  return { version, mask: best!.mask, size: best!.modules.length, modules: best!.modules }
}
