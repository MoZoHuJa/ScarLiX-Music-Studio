#!/usr/bin/env node
// Simulated ScarLiX Companion phone (Milestones 4–5 verification tool).
//
// Speaks the real pairing protocol to a running desktop studio over HTTPS,
// pinning the certificate fingerprint exactly like the Android app does.
// Used to verify pairing/approval/remote/pads without a physical phone;
// it is a test tool, not part of the shipped product.
//
// Usage:
//   node tools/companion-sim.mjs pair --host 192.168.1.20 --port 38766 \
//        --code 123456 --fingerprint <sha256hex> --name "Sim phone"
//   node tools/companion-sim.mjs pair --qr 'scarlix://pair?...' --name "Sim phone"
//   node tools/companion-sim.mjs command --host ... --port ... \
//        --fingerprint <sha256hex> --token <token> --type play|pause|stop|
//        record-start|record-stop|count-in-toggle|pad:kick
//   node tools/companion-sim.mjs status --host ... --port ... \
//        --fingerprint <sha256hex> --token <token>
//   node tools/companion-sim.mjs banks --host ... --token <token>
//   node tools/companion-sim.mjs select-bank --host ... --token <token> --bank builtin:kit808
//   node tools/companion-sim.mjs pad --host ... --token <token> \
//        --bank builtin:kit808 --pad builtin:kit808:kick [--velocity 100]
//   node tools/companion-sim.mjs mic --host ... --token <token> \
//        [--seconds 3] [--freq 440] [--jitter-ms 30] [--reorder 3] \
//        [--loss-every 17] [--mute-from 1.0 --mute-to 1.5] \
//        [--disconnect-after 1.5]
// `mic` streams framed mono 48 kHz PCM16 (Milestone 6) with optional
// artificial jitter/reorder/loss/mute/disconnect, and prints the
// desktop's jitter-buffer statistics from the stream response.
// `pad`/`command` print elapsedMs: local request→response time in this VM,
// not a phone/Wi-Fi latency claim.
//
// `pair` prints JSON lines as the flow progresses and waits for the parent
// to approve on the desktop; the final line carries the device token.
import https from 'https'

function args(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') ? 'true' : argv[++i]
  }
  return out
}

function request({ host, port, fingerprint }, method, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host, port, path, method, rejectUnauthorized: false,
        headers: { 'Content-Type': 'application/json', ...headers }
      },
      (res) => {
        const peer = res.socket.getPeerCertificate()
        const actual = peer.fingerprint256.replace(/:/g, '').toLowerCase()
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          if (fingerprint && actual !== fingerprint.toLowerCase()) {
            reject(new Error(`Certificate fingerprint mismatch: expected ${fingerprint}, got ${actual}`))
            return
          }
          let json = null
          try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { /* keep null */ }
          resolve({ status: res.statusCode, json, fingerprint: actual })
        })
      }
    )
    req.on('error', reject)
    req.end(body === undefined ? undefined : JSON.stringify(body))
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function pair(opts) {
  let { host, port, code, secret, fingerprint } = opts
  if (opts.qr) {
    const url = new URL(opts.qr)
    host = url.searchParams.get('h')
    port = url.searchParams.get('p')
    code = url.searchParams.get('c')
    secret = url.searchParams.get('s')
    fingerprint = url.searchParams.get('fp')
  }
  const target = { host, port: Number(port), fingerprint }
  const name = opts.name || 'Simulated phone'
  const first = await request(target, 'POST', '/v1/pair', { code, secret, deviceName: name })
  console.log(JSON.stringify({ step: 'pair-request', status: first.status, ...first.json, pollSecret: undefined }))
  if (first.status !== 202) process.exit(2)
  const { requestId, pollSecret } = first.json
  for (let attempt = 0; attempt < 120; attempt++) {
    await sleep(1000)
    const poll = await request(target, 'GET', `/v1/pair/${requestId}`, undefined, { 'x-poll-secret': pollSecret })
    console.log(JSON.stringify({ step: 'pair-poll', status: poll.status, ...poll.json }))
    if (poll.json?.status === 'approved') return
    if (poll.json?.status !== 'pending') process.exit(3)
  }
  console.error('Timed out waiting for approval')
  process.exit(4)
}


function micFrame(seq, samples, muted) {
  const header = Buffer.alloc(24)
  header.write('SLXM', 0, 'ascii')
  header.writeUInt8(1, 4)
  header.writeUInt8(muted ? 1 : 0, 5)
  header.writeUInt16LE(24, 6)
  header.writeUInt32LE(seq >>> 0, 8)
  header.writeBigUInt64LE(BigInt(seq * 20000), 12) // capture ts: 20 ms/frame
  header.writeUInt32LE(samples.length, 20)
  const payload = Buffer.alloc(samples.length * 2)
  samples.forEach((s, i) => payload.writeInt16LE(muted ? 0 : s, i * 2))
  return Buffer.concat([header, payload])
}

async function mic(opts) {
  const target = { host: opts.host, port: Number(opts.port), fingerprint: opts.fingerprint }
  const auth = { Authorization: `Bearer ${opts.token}` }
  const seconds = Number(opts.seconds || 3)
  const freq = Number(opts.freq || 440)
  const jitterMs = Number(opts['jitter-ms'] || 0)
  const reorder = Number(opts.reorder || 0)
  const lossEvery = Number(opts['loss-every'] || 0)
  const muteFrom = opts['mute-from'] === undefined ? -1 : Number(opts['mute-from'])
  const muteTo = opts['mute-to'] === undefined ? -1 : Number(opts['mute-to'])
  const disconnectAfter = opts['disconnect-after'] === undefined ? -1 : Number(opts['disconnect-after'])
  const start = await request(target, 'POST', '/v1/mic/start',
    { sampleRate: 48000, channels: 1, encoding: 'pcm_s16le', frameMs: 20 }, auth)
  console.log(JSON.stringify({ step: 'mic-start', httpStatus: start.status, ...start.json }))
  if (start.status !== 200) process.exit(5)
  const sessionId = start.json.sessionId
  const totalFrames = Math.round(seconds * 50)
  const frames = []
  for (let seq = 0; seq < totalFrames; seq++) {
    if (lossEvery > 0 && seq > 0 && seq % lossEvery === 0) continue // lost packet
    const atSec = seq / 50
    const muted = muteFrom >= 0 && atSec >= muteFrom && atSec < muteTo
    const samples = new Int16Array(960)
    for (let i = 0; i < 960; i++) {
      const t = (seq * 960 + i) / 48000
      // sine with a slow amplitude envelope, like a held sung note
      samples[i] = Math.round(Math.sin(2 * Math.PI * freq * t) * 0.5 *
        (0.7 + 0.3 * Math.sin(2 * Math.PI * 0.5 * t)) * 32767)
    }
    frames.push({ seq, bytes: micFrame(seq, samples, muted) })
  }
  // deterministic reorder: reverse each window of `reorder` frames
  const ordered = []
  if (reorder > 1) {
    for (let i = 0; i < frames.length; i += reorder) {
      ordered.push(...frames.slice(i, i + reorder).reverse())
    }
  } else ordered.push(...frames)
  const startedAt = performance.now()
  const result = await new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: target.host, port: target.port, method: 'POST',
        path: `/v1/mic/stream?session=${sessionId}`, rejectUnauthorized: false,
        headers: { 'Content-Type': 'application/vnd.scarlix.pcm', ...auth }
      },
      (res) => {
        const peer = res.socket.getPeerCertificate()
        const actual = peer.fingerprint256.replace(/:/g, '').toLowerCase()
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          if (target.fingerprint && actual !== target.fingerprint.toLowerCase()) {
            reject(new Error('Certificate fingerprint mismatch'))
            return
          }
          let json = null
          try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { /* keep null */ }
          resolve({ status: res.statusCode, json })
        })
      }
    )
    req.on('error', (error) => {
      // a deliberate disconnect destroys our own socket; that is the test
      if (disconnectAfter >= 0) resolve({ status: 0, json: { disconnected: true } })
      else reject(error)
    })
    void (async () => {
      let sent = 0
      for (const frame of ordered) {
        if (disconnectAfter >= 0 && sent / 50 >= disconnectAfter) {
          req.destroy()
          return
        }
        req.write(frame.bytes)
        sent++
        // pace at real time, plus deterministic pseudo-jitter
        const jitter = jitterMs > 0 ? ((frame.seq * 37) % (jitterMs * 2 + 1)) - jitterMs : 0
        await sleep(Math.max(0, 20 + jitter))
      }
      req.end()
    })()
  })
  console.log(JSON.stringify({
    step: 'mic-stream', httpStatus: result.status,
    elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
    sentFrames: ordered.length, ...result.json
  }))
  if (result.status >= 400) process.exit(5)
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  const opts = args(rest)
  if (command === 'pair') return pair(opts)
  const target = { host: opts.host, port: Number(opts.port), fingerprint: opts.fingerprint }
  const auth = { Authorization: `Bearer ${opts.token}` }
  if (command === 'status') {
    const res = await request(target, 'GET', '/v1/status', undefined, auth)
    console.log(JSON.stringify({ httpStatus: res.status, ...res.json }))
    return
  }
  if (command === 'command') {
    const [type, padId] = String(opts.type || '').split(':')
    const body = padId ? { type, padId } : { type }
    const started = performance.now()
    const res = await request(target, 'POST', '/v1/command', body, auth)
    console.log(JSON.stringify({
      httpStatus: res.status, elapsedMs: Math.round((performance.now() - started) * 10) / 10, ...res.json
    }))
    if (res.status >= 400) process.exit(5)
    return
  }
  if (command === 'banks') {
    const res = await request(target, 'GET', '/v1/banks', undefined, auth)
    console.log(JSON.stringify({ httpStatus: res.status, ...res.json }))
    if (res.status >= 400) process.exit(5)
    return
  }
  if (command === 'select-bank') {
    const res = await request(target, 'POST', '/v1/bank', { bankId: opts.bank }, auth)
    console.log(JSON.stringify({ httpStatus: res.status, ...res.json }))
    if (res.status >= 400) process.exit(5)
    return
  }
  if (command === 'mic') return mic(opts)
  if (command === 'pad') {
    const body = {
      type: 'pad',
      ...(opts.bank ? { bankId: opts.bank } : {}),
      padId: opts.pad,
      ...(opts.velocity ? { velocity: Number(opts.velocity) } : {})
    }
    const started = performance.now()
    const res = await request(target, 'POST', '/v1/command', body, auth)
    console.log(JSON.stringify({
      httpStatus: res.status, elapsedMs: Math.round((performance.now() - started) * 10) / 10, ...res.json
    }))
    if (res.status >= 400) process.exit(5)
    return
  }
  console.error('Usage: companion-sim.mjs pair|status|command|banks|select-bank|pad|mic --host H --port P --fingerprint FP ...')
  process.exit(1)
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
