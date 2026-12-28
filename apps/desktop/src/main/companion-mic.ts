// ScarLiX phone-microphone audio protocol + jitter buffer (Milestone 6,
// spec §6.5). Pure and testable: no sockets, no Electron, no filesystem.
// companion.ts wires this to the authenticated HTTPS companion service.
//
// Transport decision: one long-lived HTTPS POST carries framed PCM
// (chunked request body) over the same TLS connection family as pairing
// and commands, with the certificate fingerprint pinned from the QR code.
// That reuses the proven M4 trust model and needs no new dependency
// (no WebSocket library in the desktop or the Android skeleton); control
// and status stay on the existing JSON endpoints. If real-phone latency
// measurements later demand a persistent bidirectional channel, WSS can
// replace this without changing the frame format below.
//
// Wire format (explicit, spec §6.5): mono 48 kHz signed-16 little-endian
// PCM, 20 ms frames (960 samples). Every frame is self-describing:
//
//   offset  size  field
//   0       4     magic "SLXM"
//   4       1     protocol version (1)
//   5       1     flags (bit 0: muted on the phone — payload is silence)
//   6       2     header length (24), little-endian
//   8       4     sequence number, uint32 LE (starts at 0, +1 per frame)
//   12      8     capture timestamp, uint64 LE microseconds since stream
//                 start on the phone's monotonic clock
//   20      4     sample count, uint32 LE (payload = sampleCount * 2 bytes)
//   24      …     PCM16LE payload
//
// The desktop jitter buffer reorders frames, conceals loss with silence,
// drops duplicates/late frames, and reports honest statistics. It does
// not claim professional low latency: the target buffer alone adds
// ~120 ms, which is fine for home recording and is published in the UI.

export const MIC_SAMPLE_RATE = 48_000
export const MIC_CHANNELS = 1
export const MIC_ENCODING = 'pcm_s16le'
export const MIC_FRAME_MS = 20
export const MIC_FRAME_SAMPLES = (MIC_SAMPLE_RATE * MIC_FRAME_MS) / 1000 // 960
export const MIC_HEADER_BYTES = 24
export const MIC_FRAME_VERSION = 1
export const MIC_FLAG_MUTED = 0x01
/** Target jitter-buffer depth: 6 frames × 20 ms. */
export const MIC_JITTER_TARGET_MS = 120
/** A missing frame is declared lost once this many newer frames arrived. */
export const MIC_REORDER_WINDOW_FRAMES = 8
/** Hard bound so a misbehaving phone cannot grow memory without limit. */
export const MIC_MAX_BUFFERED_FRAMES = 100 // 2 s
/** Longest single stream the desktop accepts (home-recording guard rail). */
export const MIC_MAX_STREAM_MS = 30 * 60_000

export interface MicFormat {
  sampleRate: number
  channels: number
  encoding: string
  frameMs: number
}

/** Strict schema for POST /v1/mic/start. Only the M6 format is accepted;
 *  anything else is refused honestly instead of silently resampled. */
export function parseMicStart(value: unknown): MicFormat | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const body = value as Record<string, unknown>
  const keys = Object.keys(body)
  if (!keys.every((k) => k === 'sampleRate' || k === 'channels' || k === 'encoding' || k === 'frameMs')) {
    return null
  }
  if (body.sampleRate !== MIC_SAMPLE_RATE || body.channels !== MIC_CHANNELS ||
      body.encoding !== MIC_ENCODING || body.frameMs !== MIC_FRAME_MS) return null
  return {
    sampleRate: MIC_SAMPLE_RATE, channels: MIC_CHANNELS,
    encoding: MIC_ENCODING, frameMs: MIC_FRAME_MS
  }
}

/** Strict schema for POST /v1/mic/stop. */
export function parseMicStop(value: unknown): { sessionId: string } | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const body = value as Record<string, unknown>
  if (Object.keys(body).length !== 1) return null
  if (typeof body.sessionId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.sessionId)) return null
  return { sessionId: body.sessionId }
}

export interface MicFrame {
  seq: number
  /** microseconds since stream start on the phone's monotonic clock */
  captureTsUs: number
  muted: boolean
  /** PCM16LE payload, sampleCount * 2 bytes */
  pcm: Buffer
  sampleCount: number
}

export function encodeMicFrame(frame: {
  seq: number
  captureTsUs: number
  muted?: boolean
  pcm: Buffer
}): Buffer {
  const header = Buffer.alloc(MIC_HEADER_BYTES)
  header.write('SLXM', 0, 'ascii')
  header.writeUInt8(MIC_FRAME_VERSION, 4)
  header.writeUInt8(frame.muted ? MIC_FLAG_MUTED : 0, 5)
  header.writeUInt16LE(MIC_HEADER_BYTES, 6)
  header.writeUInt32LE(frame.seq >>> 0, 8)
  header.writeBigUInt64LE(BigInt(Math.max(0, Math.round(frame.captureTsUs))), 12)
  header.writeUInt32LE(frame.pcm.length / 2, 20)
  return Buffer.concat([header, frame.pcm])
}

export class MicFrameError extends Error {}

/**
 * Incremental frame parser for the HTTPS request body: network chunks do
 * not align with frame boundaries, so bytes accumulate until a whole
 * frame is present. Any malformed header throws MicFrameError and the
 * service ends the stream — a phone sending garbage loses its session,
 * it does not get to probe the parser indefinitely.
 */
export class MicFrameParser {
  private buffered = Buffer.alloc(0)

  push(chunk: Buffer): MicFrame[] {
    this.buffered = Buffer.concat([this.buffered, chunk])
    if (this.buffered.length > MIC_MAX_BUFFERED_FRAMES * (MIC_HEADER_BYTES + MIC_FRAME_SAMPLES * 2)) {
      throw new MicFrameError('audio stream is sending faster than real time')
    }
    const frames: MicFrame[] = []
    for (;;) {
      if (this.buffered.length < MIC_HEADER_BYTES) break
      const b = this.buffered
      if (b.toString('ascii', 0, 4) !== 'SLXM') throw new MicFrameError('bad audio frame magic')
      if (b.readUInt8(4) !== MIC_FRAME_VERSION) throw new MicFrameError('unsupported audio frame version')
      const flags = b.readUInt8(5)
      if (flags & ~MIC_FLAG_MUTED) throw new MicFrameError('unknown audio frame flags')
      if (b.readUInt16LE(6) !== MIC_HEADER_BYTES) throw new MicFrameError('bad audio frame header length')
      const sampleCount = b.readUInt32LE(20)
      // 10–40 ms of mono 48 kHz; the M6 format is exactly 20 ms, the range
      // leaves room for a future frame-size change without a version bump
      if (sampleCount < 480 || sampleCount > 1920) throw new MicFrameError('bad audio frame size')
      const total = MIC_HEADER_BYTES + sampleCount * 2
      if (this.buffered.length < total) break
      frames.push({
        seq: b.readUInt32LE(8),
        captureTsUs: Number(b.readBigUInt64LE(12)),
        muted: (flags & MIC_FLAG_MUTED) !== 0,
        pcm: Buffer.from(b.subarray(MIC_HEADER_BYTES, total)),
        sampleCount
      })
      this.buffered = Buffer.from(this.buffered.subarray(total))
    }
    return frames
  }

  /** Bytes left over at end of stream (a truncated final frame). */
  get pendingBytes(): number {
    return this.buffered.length
  }
}

/** Peak/RMS of one PCM16LE frame, 0..1. */
export function pcmLevel(pcm: Buffer): { peak: number; rms: number } {
  let peak = 0
  let sum = 0
  const samples = Math.floor(pcm.length / 2)
  for (let i = 0; i < samples; i++) {
    const v = pcm.readInt16LE(i * 2) / 32768
    const a = Math.abs(v)
    if (a > peak) peak = a
    sum += v * v
  }
  return { peak, rms: samples ? Math.sqrt(sum / samples) : 0 }
}

export interface MicStats {
  receivedFrames: number
  releasedFrames: number
  lostFrames: number
  duplicateFrames: number
  lateFrames: number
  reorderedFrames: number
  mutedFrames: number
  overflowFrames: number
  /** smoothed |arrival − expected| spacing error, ms */
  jitterMs: number
  /** capture-clock vs arrival-clock drift estimate, ppm (signed) */
  driftPpm: number
  /** last released frame level */
  levelPeak: number
  levelRms: number
  /** target buffer + frame duration; the honest added-latency floor */
  bufferedLatencyMs: number
  /** measured arrival→release wait in the jitter buffer (VM/phone alike) */
  avgWaitedMs: number
  maxWaitedMs: number
  quality: 'good' | 'weak' | 'poor' | 'silent'
  warning: string | null
}

export interface ReleasedFrame {
  seq: number
  pcm: Buffer
  muted: boolean
  /** true when this is silence inserted for a lost packet */
  concealed: boolean
  levelPeak: number
  levelRms: number
  /** ms between this frame's arrival and its release from the buffer */
  waitedMs: number
}

const silence = (samples: number): Buffer => Buffer.alloc(samples * 2)

/**
 * Reorder/loss-concealment jitter buffer. Frames are released in sequence
 * order once the buffer holds the target depth (so a slightly late frame
 * can still land in place); a gap wider than the reorder window is
 * concealed with silence and counted as loss. Clock-injected for tests.
 */
export class JitterBuffer {
  private pending = new Map<number, { frame: MicFrame; arrivedAtMs: number }>()
  // protocol sequence numbers start at 0, so a reordered first window
  // (2,1,0) still releases from 0 instead of treating 0/1 as late
  private nextSeq: number | null = 0
  private highestSeq = -1
  private firstArrivalMs: number | null = null
  private firstCaptureUs: number | null = null
  private lastArrivalMs: number | null = null
  private lastCaptureUs: number | null = null
  private jitterMs = 0
  private levelPeak = 0
  private levelRms = 0
  private waitedTotalMs = 0
  private waitedCount = 0
  private waitedMaxMs = 0
  private counts = {
    received: 0, released: 0, lost: 0, duplicates: 0,
    late: 0, reordered: 0, muted: 0, overflow: 0
  }

  constructor(
    private targetMs: number = MIC_JITTER_TARGET_MS,
    private reorderWindow: number = MIC_REORDER_WINDOW_FRAMES
  ) {}

  private get targetFrames(): number {
    return Math.max(1, Math.round(this.targetMs / MIC_FRAME_MS))
  }

  /** Feed one arrived frame; returns frames released in order. */
  push(frame: MicFrame, arrivedAtMs: number): ReleasedFrame[] {
    this.counts.received++
    if (frame.muted) this.counts.muted++
    if (this.firstArrivalMs === null) {
      this.firstArrivalMs = arrivedAtMs
      this.firstCaptureUs = frame.captureTsUs
    }
    if (this.lastArrivalMs !== null && this.lastCaptureUs !== null) {
      // spacing error vs the phone's capture clock (RFC 3550 style EWMA)
      const arrivalDelta = arrivedAtMs - this.lastArrivalMs
      const captureDelta = (frame.captureTsUs - this.lastCaptureUs) / 1000
      const error = Math.abs(arrivalDelta - captureDelta)
      this.jitterMs += (error - this.jitterMs) / 16
    }
    this.lastArrivalMs = arrivedAtMs
    this.lastCaptureUs = frame.captureTsUs

    if (this.nextSeq !== null && frame.seq < this.nextSeq) {
      // already released (duplicate) or concealed past (late)
      if (this.pending.has(frame.seq)) this.counts.duplicates++
      else this.counts.late++
      return this.release(arrivedAtMs, false)
    }
    if (this.pending.has(frame.seq)) {
      this.counts.duplicates++
      return this.release(arrivedAtMs, false)
    }
    if (frame.seq < this.highestSeq) this.counts.reordered++
    this.highestSeq = Math.max(this.highestSeq, frame.seq)
    if (this.pending.size >= MIC_MAX_BUFFERED_FRAMES) {
      this.counts.overflow++
      return this.release(arrivedAtMs, true)
    }
    this.pending.set(frame.seq, { frame, arrivedAtMs })
    return this.release(arrivedAtMs, false)
  }

  /** Release everything still buffered (stream end), concealing gaps. */
  flush(nowMs: number): ReleasedFrame[] {
    return this.release(nowMs, true)
  }

  private release(nowMs: number, flushAll: boolean): ReleasedFrame[] {
    const out: ReleasedFrame[] = []
    if (this.nextSeq === null) return out
    for (;;) {
      const ready = flushAll ||
        this.pending.size >= this.targetFrames ||
        (this.highestSeq - this.nextSeq >= this.reorderWindow)
      if (!ready) break
      const entry = this.pending.get(this.nextSeq)
      if (entry) {
        this.pending.delete(this.nextSeq)
        const level = entry.frame.muted ? { peak: 0, rms: 0 } : pcmLevel(entry.frame.pcm)
        this.levelPeak = level.peak
        this.levelRms = level.rms
        out.push({
          seq: entry.frame.seq,
          pcm: entry.frame.muted ? silence(entry.frame.sampleCount) : entry.frame.pcm,
          muted: entry.frame.muted,
          concealed: false,
          levelPeak: level.peak,
          levelRms: level.rms,
          waitedMs: Math.max(0, nowMs - entry.arrivedAtMs)
        })
        this.counts.released++
        const waited = Math.max(0, nowMs - entry.arrivedAtMs)
        this.waitedTotalMs += waited
        this.waitedCount++
        this.waitedMaxMs = Math.max(this.waitedMaxMs, waited)
        this.nextSeq++
      } else if (this.highestSeq >= this.nextSeq &&
                 (flushAll || this.highestSeq - this.nextSeq >= this.reorderWindow)) {
        // gap too wide to wait for: conceal with one frame of silence
        out.push({
          seq: this.nextSeq,
          pcm: silence(MIC_FRAME_SAMPLES),
          muted: false,
          concealed: true,
          levelPeak: 0,
          levelRms: 0,
          waitedMs: 0
        })
        this.counts.lost++
        this.counts.released++
        this.nextSeq++
      } else {
        break
      }
      if (!flushAll && this.pending.size < this.targetFrames &&
          this.highestSeq - this.nextSeq < this.reorderWindow) break
    }
    return out
  }

  stats(): MicStats {
    const total = this.counts.released + this.pending.size
    const lossRate = total > 0 ? this.counts.lost / Math.max(1, this.counts.released) : 0
    let driftPpm = 0
    if (this.firstArrivalMs !== null && this.lastArrivalMs !== null &&
        this.firstCaptureUs !== null && this.lastCaptureUs !== null) {
      const arrivalSpan = this.lastArrivalMs - this.firstArrivalMs
      const captureSpan = (this.lastCaptureUs - this.firstCaptureUs) / 1000
      if (arrivalSpan > 1000 && captureSpan > 0) {
        driftPpm = ((captureSpan - arrivalSpan) / arrivalSpan) * 1_000_000
      }
    }
    const quality: MicStats['quality'] =
      this.counts.received === 0 ? 'silent'
        : lossRate > 0.05 || this.jitterMs > 60 ? 'poor'
          : lossRate > 0.01 || this.jitterMs > 25 ? 'weak'
            : 'good'
    return {
      receivedFrames: this.counts.received,
      releasedFrames: this.counts.released,
      lostFrames: this.counts.lost,
      duplicateFrames: this.counts.duplicates,
      lateFrames: this.counts.late,
      reorderedFrames: this.counts.reordered,
      mutedFrames: this.counts.muted,
      overflowFrames: this.counts.overflow,
      jitterMs: Math.round(this.jitterMs * 10) / 10,
      driftPpm: Math.round(driftPpm),
      levelPeak: this.levelPeak,
      levelRms: this.levelRms,
      bufferedLatencyMs: this.targetMs + MIC_FRAME_MS,
      avgWaitedMs: this.waitedCount
        ? Math.round((this.waitedTotalMs / this.waitedCount) * 10) / 10 : 0,
      maxWaitedMs: Math.round(this.waitedMaxMs * 10) / 10,
      quality,
      warning: quality === 'poor'
        ? 'The Wi-Fi connection is weak — the phone microphone is losing sound. Move closer to the router.'
        : quality === 'weak'
          ? 'The Wi-Fi connection is shaky — some phone-microphone sound may drop out.'
          : null
    }
  }
}
