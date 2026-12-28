# Test Plan — ScarLiX Music Studio (Milestone 0)

Status 2026-12-28 (approved VM run): desktop tests **416 passed,
0 failed**; server pytest **326 passed, 10 skipped** (optional-dep
guards: torch/librosa/onnxruntime); typecheck exit 0; lint does not
exist (root `pnpm lint` exit 1, no lint script); backend `/health` OK;
`electron-vite build` exit 0; headless Electron (Xvfb) rendered Setup +
Studio, project IPC write/read round-trip OK. No real hardware tested;
audible playback/recording/MIDI/export-listening remain unverified.

## Existing upstream tests (found by reading, then executed)

- Desktop: `apps/desktop/tests/studio.test.ts` — single esbuild-bundled
  node script (`pnpm --filter desktop test`): tempo map, automation, warp,
  loop recording/comping, groups, recInput, project parse, MIDI file,
  mastering DSP/album, VST link packing, synth drums, transport, platform
  helpers, i18n help texts, etc. Header comment says logic "that does not
  need a sound card". Note its run comment mentions filter name
  `ai-music-studio-desktop`, while package name is `desktop` — verify.
- Server: `apps/server/tests/test_*.py` (46 files: library, samples,
  mastering export, beats, myvoice, elevenlabs, hardware detect, MCP app
  bridge, transcription, voice fit/train, remix, stems …). Runner per
  `.github/workflows/build.yml`: `pip install -r requirements-core.txt
  pytest pytest-asyncio`, then `cd apps/server && python -m pytest
  tests/ -q` — executed: 326 passed, 10 skipped.
- Plugin host: `packages/plugin-host/test/` C++ test plugins
  (TestGain/TestSynth/TestArp/TestVst2) + `e2e.mjs`, `e2e-vst2.mjs`
  (need built host + test plugin `-DAMS_BUILD_TEST_PLUGIN=ON`).
- Manual: `docs/TESTPLAN.md`, `docs/TESTING.md` (German), `docs/OFFENE-TESTS.md`.

## Commands executed 2026-12-28 (real results)

```bash
npx -y pnpm@10 install --frozen-lockfile   # 517 pkgs exit 0 (corepack absent; electron build script ignored -> node node_modules/electron/install.js)
npx -y pnpm@10 -r typecheck                # exit 0
npx -y pnpm@10 --filter desktop test       # 416 passed, 0 failed
npx -y pnpm@10 lint                        # exit 1 ERR_PNPM_RECURSIVE_RUN_NO_SCRIPT (no lint script)
npx -y pnpm@10 server                      # exit 0, no package matched (dead script)
cd apps/server && python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-core.txt pytest pytest-asyncio   # exit 0
.venv/bin/python -m pytest tests/ -q       # 326 passed, 10 skipped, 68.7 s
.venv/bin/python main.py & curl 127.0.0.1:38765/health   # {"status":"ok",...}; /openapi.json 200
cd apps/desktop && ../../node_modules/.bin/electron-vite build   # exit 0
xvfb-run -a electron apps/desktop --no-sandbox --disable-gpu     # Setup wizard + Studio rendered (CDP screenshot); project IPC write/read OK
```

Still to verify on a GUI/hardware machine: create project, save `.ams`
via dialog, reopen, audible play; record one take (target interface);
export one file and listen; MIDI keyboard; plugin load; Windows
installer. Record OS/device/sample-rate/buffer when done.

## Milestone 2 results (2026-12-28, VM)

- Desktop tests **456 passed, 0 failed** (19 new: beat grid ⇄ notes
  round-trip/presets, track kinds, take list/choice, trim patches, piano
  layout, labels, two-source save/reopen parse, export naming, WAV
  peak/RMS measuring incl. silence/garbage).
- Typecheck exit 0; `electron-vite build` exit 0. Server untouched.
- Headless Electron acceptance (Xvfb, throwaway HOME, CDP, autoplay policy
  flag for synthetic clicks): **28/28** — Beat preset (13 steps), 4 notes
  recorded from on-screen piano, Play together with advancing position,
  vocal attempt honest error (no input device in VM), rename, autosave
  `.ams` parsed back (Beat 13 notes + Keyboard 4 notes + My Voice), parsed
  project rendered via real `renderMix` in the app renderer to WAV
  1,058,444 bytes / 6.00 s / stereo 44.1 kHz 16-bit / peak 0.891 /
  RMS 0.062. Screenshots `docs/assets/scarlix-m2-*.png`.
- Not driven headless: native save/export GTK dialogs (preload bridge is
  frozen, dialog outside CDP) and the final IPC file write; audible
  playback/recording/MIDI hardware remain unverified.

## ScarLiX test matrix (later milestones, spec §11)

Desktop: startup/shutdown; project create/save/open/rename; playback/stop;
mic recording; MIDI keyboard; pad triggering; mute/solo/volume; undo/redo;
export + re-import/listen; Parent Mode access control (wrong PIN, lockout,
return to Child without restart); update/uninstall keeps projects;
Child Mode exposes no terminal/API keys/filesystem/network settings.

Mobile: pairing + desktop approval; code expiry/replay rejection; revoke;
Wi-Fi disconnect/reconnect; unauthorized command rejection; pad latency;
mic streaming normal/weak Wi-Fi; permission denied/re-enabled; screen
lock/background; battery/thermal; interruption recovery.

Audio quality (measure, don't guess): end-to-end mic latency, jitter,
packet loss, dropouts during playback, 10-min drift, sample-rate mismatch,
clipping/meter accuracy, monitoring feedback, phone/desktop sync.
Upstream baseline caveat: recording has no latency correction
(`docs/TESTING.md`) — baseline measurement is a Milestone 0/2 task on
real hardware (target interface + keyboard + phone), not this VM.

## Milestone 3 results (2026-12-28, VM)

- Desktop tests **470 passed, 0 failed** (14 new: audio-settings
  validation ranges, sanitization of garbage/unknown fields, persistence
  round-trip, buffer-latency math, input-routing parsing, diagnostics
  secret/path redaction, report contents, microphone-permission labels,
  PIN gating for every Parent view incl. preselection from Child Mode).
- Typecheck exit 0; `electron-vite build` exit 0. Server untouched.
- Headless Electron acceptance (Xvfb, throwaway HOME, CDP): **27/27** —
  Child Sound Lab without Add-folder/+Library controls, PIN set, Parent
  home cards, Audio setup with honest 0-input/0-output VM state and
  microphone-permission line, routing In 2 + sample rate 48,000 Hz +
  buffer 256 persisted to localStorage, input test honest failure
  ("No input device was found"), Diagnostics summary (app 1.0.204,
  upstream 0138eb7, backend offline stated, redaction note), Plugins &
  samples with folder management, return to Child re-locks, wrong PIN
  rejected, correct PIN unlocks. Screenshots
  `docs/assets/scarlix-m3-*.png`.
- Not verified in VM: real interface/microphone (meter movement, audible
  tone, ASIO), Windows permission prompts, plugin scan with real
  plugins, native save dialog for diagnostics export.

## Milestone 4 results (2026-12-28, VM)

- Desktop tests **496 passed, 0 failed** (26 new: command schema/unknown
  rejection, role gating, token hash-only verification, device-name
  hygiene, pairing throttle, QR payload round-trip, self-signed
  certificate parse/self-verify/fingerprint, QR matrices pinned to an
  independent encoder's reference hashes, Connect Phone PIN gating, and a
  real-HTTPS loopback integration test: unpaired 401, wrong code 401,
  pending → approve → token exactly once, second poll 404, status,
  play reaching the engine callback, pad without role 403, unknown
  command 400, hash-only storage, expired code 410, revoke → 401,
  rate limit 429).
- Typecheck exit 0; `electron-vite build` exit 0. Server untouched.
- Headless Electron acceptance (Xvfb, throwaway HOME, CDP, simulated
  phone `tools/companion-sim.mjs`): **25/25** — Child Mode start, PIN set,
  Connect Phone, service on with LAN bind, QR + code shown, unpaired
  command 401, pending approval UI, approve, token delivery, status,
  play/pad/count-in/pause reaching the engine (status flips observed),
  record-start honest "No input device found" error, record-stop, stop,
  replayed QR rejected, Child Mode connected-phone indicator, companion
  admin IPC locked in Child Mode, revoke, revoked token 401. Screenshots
  `docs/assets/scarlix-m4-*.png`; the QR in the Connect Phone screenshot
  decodes to the pairing payload (zxing-cpp).
- VM limitation: the VM's only non-loopback address (198.19.0.2, host0) is
  intercepted by host networking — a plain HTTP or HTTPS server bound
  there cannot be reached from inside the VM (probed separately). The
  service bound that LAN address successfully; the simulated-phone flow
  then ran over loopback against the same service/protocol/TLS.
- Not verified: real Android phone on home Wi-Fi (pairing, latency, Wi-Fi
  drop/reconnect, screen lock, battery), Android app compilation (no
  Java/Android SDK in the VM), Windows firewall behaviour, audible result.

## Milestone 5 results (2026-12-28, VM)

- Desktop tests **520 passed, 0 failed** (24 new: built-in bank IDs/pads,
  legacy bare pad IDs, custom-bank parse dropping fake built-ins and
  non-audio paths, phone projection hiding sample paths with honest
  missing status, recording-settings defaults, bank-selection schema,
  capture transformation — quantized drum note, exact-timing sample clip
  with file duration, project metadata without secrets/paths,
  Undo-snapshot immutability, save/reopen round-trip — and a real-HTTPS
  banks integration test: parent creates bank + sample pad, built-ins
  immutable, banks download without paths, unpaired 401, no-role 403,
  per-device bank selection visible on desktop, unknown bank/pad 404,
  pad trigger with record flag, status bank/recording fields, missing
  sample 409 + missing marking, service restart reconnect restoring
  bank/settings with the same token, revoke → 401).
- Typecheck exit 0; `electron-vite build` exit 0. Server untouched,
  server tests not re-run.
- Headless Electron acceptance (Xvfb, throwaway HOME, CDP, simulated
  phone): **35/35** — Child Mode start, PIN, Connect Phone pad-banks
  section, service on (loopback for the in-VM flow, same VM limitation
  as M4), custom bank created in Parent UI, sample pad added, pad
  recording + quantize on, pairing/approval, unpaired banks 401, banks
  download (4 banks, no paths), bank select shown on desktop, 5 sample
  triggers, play + drum pads while playing captured as quantized notes
  (kick beat 1.5, snare 2.75) and 5 sample audio clips, metadata without
  paths, Undo via the Child Mode button removes the last event, capture
  after Undo, real `.ams` save (notes + metadata, no token) and reopen,
  export render 705,644 B / 4.00 s / peak 0.891, unknown bank/pad 404,
  service off/on reconnect restoring bank + recording, pad after
  reconnect, Child Mode bank/recording indicator, revoke → banks 401.
  Screenshots `docs/assets/scarlix-m5-*.png`.
- Pad responsiveness measured in the VM: request→response 20.3, 21.0,
  21.1, 21.5, 33.7 ms for five sample-pad triggers (loopback, including
  simulated-phone process start per tap). This is a VM measurement only;
  real phone/Wi-Fi tap-to-sound latency is unmeasured.
- Not verified: real Android phone on home Wi-Fi (tap audibility,
  latency, Wi-Fi drop/reconnect in the app, screen lock, battery),
  Android compilation (no Java/Gradle/Android SDK in the VM), Windows
  firewall behaviour.


## Milestone 6 results (2026-12-28, VM)

- Desktop tests **536 passed, 0 failed** (16 new: mic start/stop schema
  strictness, framed PCM parsing across chunk boundaries, malformed
  magic/frame-size rejection, jitter-buffer reorder/loss concealment/
  duplicate/late/muted counting, weak-network quality + warning, take
  transformation to a distinct named track with metadata and no secrets,
  WAV encode/stats, and a real-HTTPS mic integration test: unpaired 401,
  no-role 403, bad format 400, reordered/lost/muted stream released in
  order with concealed silence and honest stats, status
  recording/armed/quality, desktop mute dropping frames before the
  renderer, garbage frame 400, revoke mid-stream partial + token 401).
- Typecheck exit 0; `electron-vite build` exit 0. Server untouched,
  server tests not re-run.
- Headless Electron acceptance (Xvfb, throwaway HOME, CDP, simulated
  phone streaming a real 440 Hz PCM sine): **23/23** — Child Mode start,
  PIN, Connect Phone phone-mic panel, service on (loopback for the in-VM
  flow, same VM limitation as M4/M5), pairing/approval with Microphone
  role, status mic state, live named source with meter/quality/warning,
  record take from the UI under ±15 ms artificial jitter + reorder
  windows of 3 + every-23rd-frame loss + 0.5 s mute, distinct
  `Phone Microphone · Sim phone` track + metadata without token,
  recorded WAV 2.90 s / peak 0.500 / RMS 0.204, Undo/redo, real `.ams`
  save/reopen with no missing media, export render 4.90 s / peak 0.891 /
  RMS 0.279, Child Vocal Studio source panel, disconnect mid-take keeping
  a labelled partial clip, revoke → mic start 401. Screenshots
  `docs/assets/scarlix-m6-*.png`.
- VM latency numbers (loopback, artificial impairment): jitter estimate
  56.6 ms, jitter-buffer arrival→release avg 102 ms / max 214 ms
  (120 ms target, ≈140 ms added-latency floor). Not phone/Wi-Fi/
  end-to-end latency; no professional low-latency claim.
- Not verified: real Android phone (AudioRecord, permission UX, echo
  processing, screen lock, battery), real home Wi-Fi behaviour, audible
  monitoring/feedback, Android compilation (no Java/Gradle/Android SDK
  in the VM), Windows firewall behaviour.
