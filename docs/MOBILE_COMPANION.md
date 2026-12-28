# Mobile Companion — Milestones 4–6 implemented (pairing, remote, pads, phone microphone)

Nothing mobile exists upstream at `0138eb77877adf341473164fcb3f469d35a8dea1`
(no Android app, no pairing service — verified by repo map in
`docs/UPSTREAM_AUDIT.md`). Desktop remains master host; phone is a
companion instrument (mic / sample pads / remote), never a second DAW.

## Milestone 4 status (2026-12-28, VM-verified, no real phone yet)

Implemented: desktop pairing service in the Electron main process
(`src/main/companion.ts`, `companion-protocol.ts`, `companion-cert.ts`),
Parent Mode → Connect Phone UI with QR + short code, approval with roles,
revoke, connected-phone indicator (Parent UI and Child Mode header), and
an Android skeleton in `apps/companion-android/` (Kotlin, SDK-only,
pairing + Remote + Sound Pads; Microphone was a labelled placeholder at
M4 and landed in Milestone 6 below).

Protocol: HTTPS JSON on port 38766, bound to one parent-chosen LAN
address, off by default and never auto-started. TLS uses a per-install
self-signed EC P-256 certificate; the phone pins its SHA-256 fingerprint
from the QR payload (`scarlix://pair?v=1&h=…&p=…&c=…&s=…&fp=…&d=…`).
Typed-code pairing learns the fingerprint on first contact and shows it;
desktop approval is the gate either way. Codes expire in 5 minutes, are
single-use and rate-limited. Device tokens are delivered once and stored
only as SHA-256 hashes. Commands (`play`, `pause`, `stop`,
`record-start`, `record-stop`, `count-in-toggle`, `pad`) are
schema-validated and role-checked; status is polled (`GET /v1/status`).
This is request/response HTTPS rather than a persistent WebSocket — same
authentication/encryption, one request per tap; revisit only if measured
latency on a real phone demands it.

Verified in the VM: desktop tests 496/496 including a real-HTTPS pairing
integration test with negative cases, and headless Electron acceptance
25/25 with a simulated phone (`tools/companion-sim.mjs`). The VM's LAN
address is intercepted by host networking, so the phone flow ran over
loopback; a real Android phone on home Wi-Fi, the Android build itself
(no Java/SDK in the VM), Windows firewall behaviour and audible results
remain unverified. Sample-pad banks/recording of pad events landed in
Milestone 5 and phone-microphone streaming in Milestone 6 (both below).

## Milestone 5 status (2026-12-28, VM-verified with simulated phone)

Desktop-owned pad banks (`src/main/companion-banks.ts`): three built-in
drum-kit banks (Drum Kit / 808 / 909, six pads each, stable IDs like
`builtin:kit808:kick`) plus parent-built custom banks from the desktop
sample library, persisted in `userData/companion-banks.json` (0600).
Parents manage banks in Parent Mode → Connect Phone → Sound pad banks
(create/delete bank, search the sample library, add/remove pads); built-in
banks are fixed. The phone only ever receives bank/pad IDs, labels,
colours and a `ready`/`missing` status — sample file paths never leave the
desktop, and a sample whose file disappeared is honestly `missing`
(trigger refused with 409, executor never sees it).

Protocol additions (same authenticated HTTPS, `sample-player` role):
`GET /v1/banks` (banks + this device's selected bank + recording flags),
`POST /v1/bank {bankId}` (per-device selection, persisted with the device
record and restored on reconnect), and pad commands
`{type:'pad', bankId, padId, velocity?}` (a bare M4 `{padId:'kick'}`
still works against the selected/default bank). Unknown bank/pad → 404,
no role → 403, unpaired/revoked → 401. Status and command responses carry
`selectedBankId`, `padRecording` and `padQuantize`. Pads send trigger
events only; the desktop plays samples locally (spec §6.5/§6.6).

Pad-event recording: a parent toggle (Connect Phone → Sound pad banks,
persisted in `companion-pad-settings.json`) with an explicit quantize
option (nearest sixteenth, labelled in the UI; off = exact timing). When
on, the phone status, the Parent UI and the Child Mode header all show
"● pads recording into the song" plus the phone's bank. Captured events
become ordinary project data (`components/parent/padRecording.ts`): drum
events as MIDI notes in a "Phone pads · <bank>" clip on a kit track,
sample events as audio clips on a "Phone Samples · <bank>" track with the
file's real duration. Bank metadata (IDs/labels/colours/sample names) is
remembered in `project.companionPads`; no pairing secrets and no sample
paths in the metadata. Each captured event is one Undo step.

Reconnect: the device token, selected bank and recording settings survive
a service stop/start (simulated Wi-Fi drop / app restart) — the phone
reconnects without re-pairing and restores its bank; after revoke it
cannot reconnect (401). The Android Sound Pads screen now renders the
desktop banks dynamically (bank chooser, coloured pad grid, missing pads
disabled, press flash, connection/recording status, Reconnect/reload);
still uncompiled in the VM (no Java/Gradle/Android SDK).

Verified in the VM: desktop tests 520/520 (24 new: bank model/projection
without paths, missing status, settings parse, bank-selection schema,
capture transformation incl. quantize/exact timing, metadata without
paths, Undo-snapshot immutability, and a real-HTTPS banks integration
test — download, select, trigger with record flag, missing sample 409,
no-role 403, unknown bank/pad 404, reconnect restoring bank/settings,
revoke 401); typecheck and `electron-vite build` exit 0; headless
Electron acceptance 35/35 with the simulated phone: custom bank created
in Parent UI, sample pad added, recording on, pairing, banks download,
bank select visible on desktop, 5 sample-pad triggers (request→response
20.3–33.7 ms on VM loopback including sim process start — a VM
measurement, not phone/Wi-Fi latency), drum pads captured as quantized
notes (kick 1.5, snare 2.75) while playing, sample events as 5 audio
clips, Undo removes the last event, real `.ams` save/reopen keeps events
and metadata without the token, export render 705,644 B / 4.00 s /
peak 0.891, unknown bank/pad 404, service off/on reconnect restoring
bank + recording, Child Mode bank/recording indicator, revoke → 401.
Screenshots `docs/assets/scarlix-m5-*.png`. **Not verified:** real phone
taps heard on desktop speakers, home Wi-Fi latency/reconnect, Android
build, Windows firewall.

## Relevant upstream integration points

- Transport/playback: `apps/desktop/src/renderer/src/audio/transport.ts`,
  `audio/engine.ts` (play/stop/record state, count-in in project model).
- Recording input abstraction: `audio/recInput.ts` (stereo/In1/In2,
  `armedTrack`, `canRecordAudio`), track fields `armed/input/inputDevice`
  in `types/index.ts`. Phone mic must become a new named input source here,
  not a parallel recording engine.
- Sample triggering: `audio/synth.ts` (built-in drums), `audio/soundbank.ts`,
  library/samples `components/library/SamplesTab.tsx`,
  `apps/server/services/samples.py` + `api/routes/samples.py`
  (desktop-owned canonical library, stable IDs).
- Existing local servers (do NOT reuse trust model): FastAPI backend
  `apps/server/main.py` binds 127.0.0.1:38765 with localhost CORS;
  JUCE host WebSocket `packages/plugin-host/src/WebSocketServer.*` is a
  local plugin channel. Companion service needs its own authenticated
  LAN listener — new `src/main/companion.ts` (Electron main) is the
  recommended home (approval UI, QR, revoke, firewall-friendly single
  process), with narrow preload IPC in `src/preload/index.ts`.
- Android app: new `apps/companion-android/` (Kotlin; native low-latency
  capture), portrait-first Mic / Sound Pads / Remote screens.

## Staged plan (spec §6, §10 M4–M6)

1. Wi-Fi LAN: QR/short-lived code, desktop approval, per-device roles
   (Mic/Pads/Remote), authenticated encrypted session (WSS with practical
   local cert/pairing strategy), rate-limited pairing, one-tap revoke,
   no public-internet exposure, avoid unrestricted 0.0.0.0.
2. Remote + pads first: pad **events** to desktop (desktop plays samples —
   low bandwidth, reliable), play/stop/record-arm with clear state.
3. Phone mic last: framed PCM (start mono 48 kHz), sequence+timestamps,
   desktop jitter buffer, packet-loss/reconnect handling, latency/quality
   UI, distinct track/source with metadata; no pairing secret in `.ams`.
4. USB only after validation on real phone/hosts (tethering/networking or
   USB audio/MIDI — never assume cable = audio interface). Bluetooth not
   a studio mic transport (discovery/control at most).

## Risks

LAN discovery/firewall variance (Windows prompt, mDNS blocking), TLS on
LAN, Wi-Fi jitter/loss/drift vs upstream's lack of recording latency
correction, phone capture latency + thermal/battery, monitoring feedback
(monitoring off by default), sample-rate mismatch (48 kHz phone vs project
rate), child safety (phone cannot delete projects/change settings/access
files). Measure latency on the actual home network/hardware; publish
numbers, not promises. Family workflow must work desktop-only without phone.


## Milestone 6 — phone microphone (2026-12-28, VM-verified with a simulated phone)

The phone can stream its microphone to the desktop as a distinct, named
input source/track. The desktop stays the master host; the phone holds no
project.

### Transport decision: chunked HTTPS streaming (not WSS)

Audio rides **one long-lived HTTPS POST with a chunked request body** over
the existing companion service (`POST /v1/mic/stream?session=…`), reusing
the M4 trust model exactly: per-install self-signed certificate, SHA-256
fingerprint pinning from the QR payload, bearer device token, role checks
and instant revoke. Reasons: no new dependency (the Android skeleton has
no WebSocket client and the desktop has no WS server), the same
authentication/role/revoke path as every other endpoint, and TCP
backpressure for free. Control and status stay on the existing JSON
endpoints. A future low-latency transport (WSS/UDP/WebRTC) would need its
own security review; this milestone deliberately does not claim
professional low latency.

### Audio protocol (`src/main/companion-mic.ts`)

- Explicit format negotiated at `POST /v1/mic/start`: **mono, 48 000 Hz,
  PCM16 little-endian, 20 ms frames** (960 samples). Anything else is
  refused with 400 and an honest message. No silent resampling.
- Framed packets, 24-byte header: magic `SLXM`, version 1, flags
  (bit 0 = phone muted), header length, **sequence number** (uint32,
  starts at 0), **capture timestamp** (uint64 µs from stream start on the
  phone's monotonic clock), sample count, then PCM16LE payload.
- Only a device with the **Microphone** role may start/stream/stop
  (unpaired 401, no role 403, revoked 401 — revoke also cuts a live
  stream). One stream per device (409), session must start streaming
  within 30 s, streams are capped at 30 minutes, malformed frames end the
  stream with 400. Content type `application/vnd.scarlix.pcm`.
- Phone mute sends silence frames with the muted flag set, so mute state
  is visible on both ends. Desktop mute (Parent Mode) drops frames in the
  main process before they reach the renderer. Monitoring is **off by
  default** and parent-only (feedback risk is labelled in the UI).
- No background capture: Android captures only from the Microphone screen
  after an explicit Start tap; leaving the screen or destroying the
  activity stops capture; the desktop shows the live source, meter and
  quality in Connect Phone and Vocal Studio. `GET /v1/status` reports
  streaming/phone-muted/desktop-muted/recording/armed/quality back to the
  phone.

### Desktop jitter buffer and recording

- Main-process jitter buffer: 120 ms target (6 frames), reorder window
  8 frames, loss concealed with silence and counted, duplicates/late
  frames dropped and counted, EWMA jitter estimate, drift estimate,
  peak/RMS level, quality `good|weak|poor|silent` with a plain-language
  weak-Wi-Fi warning. Added-latency floor ≈140 ms (buffer + frame) —
  home-recording latency, stated in the UI, not live-monitoring grade.
- Ordered frames go to the renderer as a named source
  (“<phone> microphone”). **Record phone microphone** captures an explicit
  take: PCM → mono 48 kHz WAV in the recordings folder (existing
  `saveRecording` model) → clip on a distinct
  `Phone Microphone · <phone>` track (`inputSource: companion-microphone`)
  with source metadata in `project.companionMic` (device label, sample
  rate, channels, encoding, recorded-at, partial flag, lost frames — no
  token or secret). One Undo step. If the connection drops mid-take, the
  partial take is kept and the clip is labelled
  “Phone microphone (partial — connection lost)”.

### Android

- `AudioRecord` mono 48 kHz PCM16, 20 ms frames, sequence + monotonic
  capture timestamps, chunked HTTPS with the same fingerprint pinning.
- `RECORD_AUDIO` is declared but requested at runtime **only** when the
  user is in Microphone mode and taps Start. Large level meter,
  mute/unmute (silence + flag), live state, connection quality and
  recording/armed state from `/v1/status`. Monitoring stays off.
- **Not compiled in the VM** (no Java/Gradle/Android SDK) — same honest
  status as M4/M5. Protocol behaviour was verified against the desktop
  with the simulated phone below.

### VM measurements (simulated phone, loopback — not Wi-Fi, not a phone)

`tools/companion-sim.mjs mic` generates a real 440 Hz PCM sine with
amplitude envelope. Acceptance run (7 s stream, artificial ±15 ms jitter,
reorder windows of 3, every 23rd frame dropped, 0.5 s phone mute):

- 335 frames received, 350 released (15 lost concealed with silence),
  223 reordered, 24 muted, 0 duplicates/late/overflow.
- Jitter estimate 56.6 ms under the artificial impairment; quality
  correctly reported `weak` with the Wi-Fi warning shown in the UI.
- Arrival→release wait in the jitter buffer: **avg 102 ms, max 214 ms**
  (target 120 ms). This is packet→buffer latency inside the VM; it
  excludes phone capture, Wi-Fi and sound-card output, so it is not an
  end-to-end or professional low-latency claim.
- Drift estimate in this run (23 063 ppm) is an artefact of the
  simulator's sleep-based pacing, not a phone clock measurement; it is
  reported as an estimate only.
- Recorded take: 2.90 s WAV, peak 0.500, RMS 0.204; export render
  4.90 s, peak 0.891, RMS 0.279. Disconnect mid-take kept a labelled
  1.4 s partial take. Headless acceptance 23/23, desktop tests 536/536
  (16 new). Screenshots `docs/assets/scarlix-m6-*.png`.

### Not verified (needs hardware)

Real Android phone (AudioRecord behaviour, permission UX, echo/noise
processing, screen lock, battery), real home Wi-Fi (latency, jitter,
drop/reconnect), audible monitoring/feedback behaviour, Windows 11
firewall prompt for the companion port, and end-to-end latency. The VM's
LAN address is intercepted by host networking, so the in-VM phone flow
ran over loopback against the same service/protocol/TLS as M4/M5.

## Companion install & pairing guide (Milestone 7)

**Honest status:** the Android companion exists as source in
`apps/companion-android/`; **no APK was built in the development VM**
(no Java/Gradle/Android SDK there). Desktop-only use works fully
without the phone. The guide below is what a parent follows once an
APK is published, and what a developer needs to build it.

### Build requirements (developer)

- JDK 17, Android SDK 34 (compile/target), minSdk 26 (Android 8.0+)
- Gradle 8.7 (wrapper properties in
  `apps/companion-android/gradle/wrapper/gradle-wrapper.properties`;
  the wrapper jar is not in the tree yet — use a local Gradle 8.7 or
  generate the wrapper), Android Gradle Plugin 8.5.2, Kotlin 2.0.20
  (versions pinned in `apps/companion-android/build.gradle.kts`)
- Build: `cd apps/companion-android && gradle :app:assembleDebug`
  (release signing needs a keystore that does not exist yet — a debug
  APK is for family testing, not a store release)

### Pairing (parent, EN)

1. Install ScarLiX Companion on the phone; phone and computer on the
   same home Wi-Fi.
2. Desktop: Parent Mode → Connect Phone → turn the connection on.
   A QR code and a 6-digit code appear (valid 5 minutes). On Windows,
   allow the firewall prompt for **private networks only** (port
   38766); the service is off by default and never exposed to the
   public internet.
3. Phone: type the code (or paste the QR payload text — no camera
   scanner yet), then approve the device on the desktop and choose
   roles: Microphone, Sound Pads, Remote Control. Nothing works
   before approval.
4. Microphone capture starts only manually in the app; the
   `RECORD_AUDIO` permission is requested only then. Monitoring is
   off by default. Revoke in Connect Phone cuts access immediately.

### Párovanie (rodič, SK)

Slovenský návod pre rodiča vrátane Windows firewall poznámky je
v `docs/PARENT_GUIDE_SK.md` (časť „Telefón (Android companion)“),
a ten istý súbor sa balí aj do desktopového balíka.
