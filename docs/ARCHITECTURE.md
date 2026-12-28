# Architecture — ScarLiX Music Studio (Milestone 0 audit)

Baseline: upstream `pierrecinema/ai-music-studio` @
`0138eb77877adf341473164fcb3f469d35a8dea1`, desktop v1.0.204, GPL-3.0.
First pass read-only; approved VM execution 2026-12-28 verified
install/typecheck/tests (desktop 416, server 326+10 skipped)/backend
health/electron-vite build/headless GUI launch — see
`docs/UPSTREAM_AUDIT.md`. Hardware audio/MIDI still unverified.

## Upstream layers (as found)

1. **Electron main** — `apps/desktop/src/main/`
   `index.ts` (window/app), `ipc-handlers.ts`, `files-ipc.ts`,
   `server-manager.ts` (starts Python backend), `engines.ts`/`models.ts`
   (AI engine install), `plugin-host.ts` (spawns JUCE host),
   `settings.ts`, `updater.ts`/`mac-updater.ts`, `platform.ts`,
   `sound-pack.ts`, `free-plugins.ts`, `huggingface.ts`.
2. **Preload bridge** — `apps/desktop/src/preload/index.ts`:
   `contextBridge` exposing `window.api` (server, engines, models, dialog,
   fs, project, plugins, sounds, shell …). This is the IPC boundary to
   keep narrow and validated; Child Mode must not get broader access.
3. **Renderer (React 18 + TypeScript + Zustand + Tone.js)** —
   `apps/desktop/src/renderer/src/`
   - Routing: `App.tsx` switch on `stores/ui.store.ts` `activeView`
     (`types/index.ts`: `View` union: timeline, piano-roll, mixer,
     vocal-editor, my-voice, instruments, create, library, mastering,
     stem-splitter, audio-to-midi, settings, ai-chat, karaoke,
     video-composer, cloud). Navigation UI: `components/layout/Sidebar.tsx`,
     `TopBar.tsx`, `FileMenu.tsx`.
   - State: `stores/project.store.ts`, `audio.store.ts`, `ui.store.ts`
     (persisted `ams-ui`), `plugins.store.ts`, `mastering.store.ts`,
     `musicJob.store.ts`, `ai.store.ts`, `stemSplit.store.ts`.
   - Audio engine (renderer, Web Audio): `audio/engine.ts`,
     `transport.ts`, `timemap.ts`, `recInput.ts` (In1/In2/stereo),
     `midiRecord.ts`, `synth.ts`, `soundbank.ts`, `fx.ts`, `output.ts`,
     `automation.ts`, `warp.ts`, `wav.ts`/`wavStream.ts`,
     `audio/master/*` (mastering chain/DSP/render), `audio/dsp/*` workers,
     `audio/vst/host.ts`+`link.ts` (client of JUCE host).
   - MIDI: `midi/hardware.ts` (Web MIDI start/reconnect), `devices.ts`
     (profiles/learn), `launchpad.ts`.
   - Project: `project/format.ts` (`.ams` JSON v1 parse),
     `project/io.ts` (save/open/autosave/recent/missing files),
     model in `types/index.ts` (Project/Track/Clip/Note/TakeLane/ReturnTrack).
4. **Python backend (FastAPI)** — `apps/server/main.py` binds
   `127.0.0.1:38765` (`AMS_PORT`), CORS localhost/file only.
   Routes `api/routes/*.py`, services `services/*.py` (AI engines, library,
   samples, mastering export, hardware detect, MCP). Renderer client:
   `renderer/src/lib/api.ts`; MCP bridge into open project: `lib/appBridge.ts`.
5. **JUCE plugin host (C++17)** — `packages/plugin-host/src/`
   (`Main.cpp`, `PluginHost.*`, `WebSocketServer.*`, `AudioOut.*`):
   VST3, VST2 via FST headers, optional ASIO on Windows; audio blocks and
   control over local WebSocket (`audio/vst/link.ts` protocol).
6. **Packaging** — electron-builder config inside
   `apps/desktop/package.json` (`build` key): Windows NSIS x64,
   Linux AppImage x64, `extraResources`: `packages/plugin-host/dist`
   + `apps/server` tree; `.ams` file association. Nix: `flake.nix`, `nix/*`.

Data flow (core DAW): renderer engine plays/records locally (Web Audio +
Web MIDI + getUserMedia-style input via `recInput`), project JSON via
preload IPC to main-process file dialogs; backend is for AI/library/
mastering jobs over localhost HTTP; plugin audio goes renderer ⇄ JUCE
host over WebSocket. Desktop-only recording does not need the phone or cloud.

## ScarLiX target layers (spec §5, to build in later milestones)

Presentation (Child/Parent) → workflow layer → existing audio integration
(engine/recInput/MIDI/VST host) → local services (backend + new pairing
service) → platform (Electron main, packaging). Preserve engine; add a
child-friendly presentation layer; never mock real behavior.

## Implementation map (spec §15.5 — exact files/modules)

| Feature | Change / add | Reuse as-is |
|---|---|---|
| Child Mode shell | New `renderer/src/components/child/` (home + 6 spaces), extend `types/index.ts` `View` or add `mode` in `stores/ui.store.ts`, gate in `App.tsx`, replace/hide `components/layout/Sidebar.tsx`+`TopBar.tsx` in child mode, child theme in `renderer/src/styles/` | `stores/project.store.ts`, `audio/engine.ts`, transport |
| Parent Mode | New `components/parent/` wrapping existing `components/settings/*` (AudioTab, MidiTab, PluginsTab, EnginesTab, ModelsTab, HardwareTab, McpTab), PIN/auth in `src/main/settings.ts` + new IPC in `src/main/ipc-handlers.ts` + preload `src/preload/index.ts` (no hard-coded PIN; OS account or hashed local PIN) | All settings tabs, `engines.ts`, `plugin-host.ts` |
| My Songs | New child view over `project/io.ts` (`recentProjects`, save/open), `components/library/Library.tsx` subset, `components/layout/FileMenu.tsx` actions; rename/organize via project store | `.ams` format `project/format.ts`, autosave |
| Vocal Studio | New simplified view over armed audio/vocal track recording: `audio/recInput.ts`, `components/timeline/TrackInput.tsx`, `LiveTake.tsx`, takes in `types/index.ts` `TakeLane`; reference `components/my-voice/Recording.tsx`+`recorder.ts` for meter UX. NOT `vocal-editor/` (AI singing) — keep that Parent/advanced | Engine recording, comping |
| Keyboard Studio | New view embedding `components/piano-roll/PianoRoll.tsx` (simplified), `midi/hardware.ts`+`devices.ts`, `audio/midiRecord.ts`, `audio/synth.ts`/`soundbank.ts`; audio-keyboard fallback = armed audio track | Web MIDI, piano roll, synth |
| Beat Studio | New step-sequencer/pads view writing MIDI clips (`types` Note/Clip) to a drums track (`Track.sound` kit808/kit909/drums in `audio/synth.ts`), patterns as clips; reuse `lib/band.ts` drummer patterns as starter content; samples via `components/library/SamplesTab.tsx` + `services/samples.py` | Synth drums, clip model, loop range |
| Mobile pairing service | New desktop service: prefer Electron main `src/main/companion.ts` (LAN listener, QR/short code, approval, revoke, authenticated WSS) + preload IPC + Parent UI; or backend route `apps/server/api/routes/companion.py` — decide in M4 design; must NOT reuse unauthenticated localhost assumptions. Pad/remote events → renderer workflow layer → `audio/engine.ts`/`transport.ts`; phone mic → new input source feeding `audio/recInput.ts` abstraction (jitter buffer in main or renderer worklet) | Transport, sample triggering, project model (add source metadata, no secrets in `.ams`) |
| Android companion app | New top-level `apps/companion-android/` (Kotlin, native audio capture), protocol shared doc/schema with pairing service; portrait-first Mic/Pads/Remote screens | Desktop-owned sample banks (`services/samples.py` IDs) |

## Risks (spec §15.6)

- **Audio engine integration:** two audio paths already (renderer Web Audio
  engine; JUCE host for VST/ASIO output). Phone mic must enter as a distinct
  input source in the existing recording path (`recInput`/engine), with
  sample-rate conversion (phone 48 kHz vs project rate), jitter buffer,
  drift over long takes. Upstream recording has **no latency correction**
  (`docs/TESTING.md`) — measure before promising sync.
- **Windows/Linux packaging:** unsigned NSIS (SmartScreen) and unsigned Mac;
  Linux AppImage needs FUSE2 or extract-and-run; plugin-host binary must be
  built per-OS into `packages/plugin-host/dist` before packaging
  (`extraResources`); Python backend + multi-GB AI engines installed at
  first run into user config — Child Mode must never see this; upgrades must
  preserve projects (`.ams` + library) and uninstall must not delete them.
- **Android networking:** LAN discovery (mDNS may be blocked), firewall
  prompts on Windows, TLS cert strategy for local WSS, pairing-code expiry/
  replay, revoke; never bind publicly, never trust LAN alone. USB path
  unproven — validate on real phone/hosts; Bluetooth not for studio mic.
- **Latency:** Wi-Fi jitter/packet loss, phone capture buffer, desktop
  jitter buffer, monitoring feedback if phone monitoring on (default off).
  Pad events (desktop plays samples) are low-risk; live mic is the hard path.
  Publish measured numbers only.
- **Scope/licence:** GPL-3.0 derivative obligations; AI model output rights
  differ per model; cloud features (ElevenLabs, AI chat keys) must be
  Parent-only and off by default for a child.

## Milestone 1 implemented (2026-12-28, branch `scarlix/milestone-1-shell`)

Child/Parent shell over the unchanged upstream engine; detail in
`docs/CHILD_MODE_UX.md`, screenshots `docs/assets/scarlix-m1-*.png`.

- **Shell state:** `stores/ui.store.ts` gained `mode` (`child` default on
  every launch — persisted state is forced back to child/locked in the
  persist merge), `childSpace`, `parentView`, `parentUnlocked` and the
  transition actions. Pure mapping/screen resolution in
  `components/child/spaces.ts` (`CHILD_SPACES`, `resolveShellScreen`),
  unit-tested in `apps/desktop/tests/studio.test.ts`.
- **Routing gate:** `App.tsx` renders `ChildShell` / `ParentGate` /
  `ParentShell` by `resolveShellScreen`. The complete upstream layout
  (TopBar, Sidebar, AI chat, setup wizard, all views) is preserved as the
  Parent Mode **Advanced Studio**; existing `Settings` is Parent
  **Settings & setup**. Engine, project format, backend and plugin host
  are untouched.
- **Child spaces** embed real upstream surfaces (My Songs panel over
  `project/io.ts`; Timeline; Timeline+PianoRoll; `SamplesTab`; read-only
  album overview over `mastering.store`). Beat Studio / Sound Lab /
  My Albums are labelled "Partly ready" with plain-language notes —
  no mock controls (spec §13.3).
- **Parent PIN:** main-process only (`src/main/parent-pin.ts`, IPC
  `parent:status|set-pin|verify|change-pin` in `ipc-handlers.ts`, narrow
  preload `window.api.parent`). Salted scrypt hash in
  `userData/parent-pin.json` (0600), no hard-coded PIN, format validated
  in main, 5 failures → 30 s lockout, change requires current PIN.
  Local UI gate on one OS account, not a boundary against userData
  access — stated in the Parent UI and `CHILD_MODE_UX.md`.
- **Child safety wiring:** DAW keyboard shortcuts act only in Parent
  Advanced Studio (`shortcuts/useShortcuts.ts`); the MCP app bridge and
  external-job watcher start only when a parent first opens Advanced
  Studio (once started they keep running for the session — upstream
  design, documented limitation). MIDI hardware and sound pack still
  start at launch so Keyboard Studio works.
- **Branding:** ScarLiX Music Studio in window/document title, shell
  headers, TopBar, status bar (with "based on AI Music Studio
  (GPL-3.0)"), `index.html`, electron-builder `productName`/
  `description`. Author/homepage/copyright unchanged; `appId` unchanged
  until packaging (Milestone 7).
- **Verified in VM:** typecheck exit 0; desktop tests 437 passed
  (416 upstream + 21 new shell/PIN checks); `electron-vite build` exit 0;
  headless Electron (Xvfb, throwaway HOME) opened in Child Mode, My
  Songs space rendered, Parent gate set a PIN, Parent home and Advanced
  Studio rendered, relaunch opened in Child Mode again, wrong PIN was
  rejected, correct PIN unlocked, back-to-Child worked without restart;
  `parent-pin.json` on disk held only the scrypt record (0600, no
  plaintext). Server untouched, server tests not re-run. **Not verified:**
  audible playback/recording, MIDI hardware, Windows, packaged build.

## Milestone 2 implemented (2026-12-28, branch `scarlix/milestone-2-first-workflow`)

First music workflow in Child Mode over the unchanged engine/project model;
detail in `docs/CHILD_MODE_UX.md`, screenshots `docs/assets/scarlix-m2-*.png`.

- **Workflow layer:** `components/child/workflow.ts` — pure, unit-tested
  logic: child track kinds (voice/keyboard/beat), drum pads + 16-step
  pattern ⇄ MIDI notes (pattern = ordinary clip notes, backward-compatible
  `.ams`), take listing/choice, non-destructive clip trim patches, piano
  key layout, plain position/time labels, export file naming, WAV PCM
  measuring (`wavPcmStats`).
- **Studios UI:** `components/child/ChildStudios.tsx` — Vocal (mic status,
  count-in, `startRecording`, live meter, takes), Keyboard (MIDI status,
  on-screen piano via `noteOn/noteOff`, `startMidiRecording`, note-block
  roll), Beat (pads via `previewNote`, sequencer, presets, loop, record
  pads), plain track view (mute/solo/volume/position) and simple export
  panel (`renderMix` + `exporter.write/mp3`, listen-back). `ChildShell`
  My Songs gained an unsaved-work guard, track view and export; spaces.ts
  surfaces are now `vocal-studio`/`keyboard-studio`/`beat-studio`, Beat
  Studio is `ready`; Sound Lab and My Albums remain `partial`.
- **Verified in VM:** typecheck exit 0; desktop tests 456 passed
  (437 + 19 new workflow/acceptance checks); `electron-vite build` exit 0;
  headless Electron acceptance 28/28 (preset → record keys → play together
  → honest vocal failure without mic → rename → autosave `.ams` parsed with
  both sources → real `renderMix` WAV 6.00 s, peak 0.891, RMS 0.062).
  Native save/export dialogs are not drivable headless (frozen preload
  bridge, GTK dialog outside CDP) — dialog + final IPC write unverified in
  VM. Server untouched, server tests not re-run. **Not verified:** audible
  playback, microphone recording, MIDI hardware, Windows, packaged build.

## Milestone 3 implemented (2026-12-28, branch `scarlix/milestone-3-parent-audio`)

Parent Mode audio setup, plugin/sample management and diagnostics over the
existing upstream engine; detail in `docs/CHILD_MODE_UX.md`, screenshots
`docs/assets/scarlix-m3-*.png`.

- **What upstream already supported (verified by reading + VM run):**
  device enumeration/selection and persisted settings in
  `audio/output.ts` (`ams-audio-device`: system driver via `setSinkId`/
  `getUserMedia`, sample rate + buffer via AudioContext options, driver
  error compensation; ASIO/other JUCE driver types through the plugin
  host with device/rate/buffer/output-pair/panel/underruns), per-track
  input routing In 1 / In 2 / stereo (`audio/recInput.ts`,
  `components/timeline/TrackInput.tsx`), plugin folders/scan/host state
  (`components/settings/PluginsTab.tsx`, `stores/plugins.store.ts`),
  sample folders (`components/library/SamplesTab.tsx` + backend
  `/samples/*`), and a diag log IPC (`main/files-ipc.ts` `diag:*`).
  The engine does not expose a separate "restart" for rate/buffer:
  changing them rebuilds live playback (brief pause), stated in the UI.
- **New Parent views** (`ParentView`/`ShellScreen` extended, all behind
  the PIN gate): `components/parent/ParentSetup.tsx` —
  **Audio setup** (driver/input/output from the real device list, honest
  no-device and disconnected-device states, microphone permission state,
  parent input-routing default applied to the song's audio/vocal tracks
  and persisted as `scarlix-input-routing`, two-channel input signal
  meter opened only on demand, test tone, sample rate/buffer/compensation
  for the system driver, upstream `HostDeviceSection` for ASIO/host),
  **Plugins & samples** (existing `PluginsTab` + `SamplesTab` with folder
  management), **Diagnostics** (versions incl. upstream baseline,
  backend `/health`, audio/MIDI devices, project/recent paths, plugin and
  sample-folder state, redacted log tail, copy/save/clear/detailed-log
  toggle; nothing sent automatically).
- **Validation:** `audio/audioSettingsModel.ts` — pure
  sanitize/parse/serialize for audio settings (offered rates/buffers,
  compensation clamp, host rate/buffer ranges, unknown fields dropped),
  wired into `audio/output.ts` load/save so stored garbage becomes safe
  defaults. `components/parent/diagnostics.ts` — pure report builder +
  `redactSecrets` (key/token assignments, Authorization headers, provider
  key shapes, user names in paths) applied before diagnostics are shown,
  copied or saved.
- **Child Mode hardening:** Sound Lab now embeds
  `SamplesTab manageFolders={false}` — listen/add-to-song only; add/remove
  sample folders, Ableton library adoption and copy-to-Library are
  Parent-only. DAW shortcuts remain Parent-Advanced-only; every Parent
  view resolves to the PIN gate while locked (unit-tested), and returning
  to Child Mode re-locks (headless-verified).
- **Verified in VM:** typecheck exit 0; desktop tests 470 passed
  (456 + 14 new validation/persistence/redaction/gating checks);
  `electron-vite build` exit 0; headless Electron 27/27 (Child Sound Lab
  without folder controls → PIN set → Audio setup honest "0 input, 0
  output" state → routing In 2 + 48 kHz + 256 buffer persisted → input
  test honest "No input device was found" → Diagnostics summary/redaction
  → Plugins & samples with folder management → back to Child re-locks →
  wrong PIN rejected, correct PIN unlocks). Backend was offline in the
  throwaway-HOME run and Diagnostics said so. Server untouched, server
  tests not re-run. **Not verified:** real audio interface (device
  selection with actual hardware, audible test tone, live input meter
  movement, ASIO panel), microphone permission prompts on Windows,
  plugin host scan with real plugins, Windows/packaged build.

## Milestone 4 additions (2026-12-28)

- **Desktop companion service** (`src/main/companion.ts` +
  `companion-protocol.ts` + `companion-cert.ts`): HTTPS listener in the
  Electron main process, off by default and never auto-started; a parent
  turns it on in Parent Mode → Connect Phone. It binds one chosen LAN
  interface address on port 38766 (never a blind 0.0.0.0), TLS 1.2+ with a
  per-install self-signed EC P-256 certificate generated without external
  tools (`companion-cert.ts`, stored in userData mode 0600); the phone pins
  its SHA-256 fingerprint from the QR payload.
- **Pairing:** QR payload (`scarlix://pair?...`, rendered by the in-repo
  QR encoder `components/parent/qr.ts`, byte mode EC-M v1–10, pinned to
  reference matrices in tests) carries a 32-byte short-lived secret plus
  fingerprint; a 6-digit typed code is the fallback. Codes expire in
  5 minutes, are single-use, rate-limited per address and globally, and a
  pending request still needs explicit desktop approval with roles
  (Microphone / Sample Player / Remote Control; Microphone grants nothing
  until Milestone 6 and the UI says so). Approved devices get a random
  token handed over exactly once; only its SHA-256 hash is stored
  (`companion-devices.json`, 0600). Revoke deletes the device immediately.
- **Event channel:** authenticated HTTPS JSON (`/v1/status`,
  `/v1/command`) instead of WSS — same TLS + token authentication and
  strict schema validation, one request per command, status polled by the
  phone. Commands are a closed set (play/pause/stop/record-start/
  record-stop/count-in-toggle/pad) role-checked per device; unknown
  commands are rejected. The renderer executes them on the real engine
  (`components/parent/companionExecutor.ts`) in any mode and reports
  song/playing/recording/armed/count-in status back. Administration IPC
  requires Parent Mode unlocked in the main process (PIN verify sets the
  flag, returning to Child Mode clears it); Child Mode only sees a
  read-only connected-phone indicator.
- **Android skeleton** (`apps/companion-android/`): Kotlin, SDK-only
  (no third-party runtime deps), INTERNET + ACCESS_NETWORK_STATE only, no
  RECORD_AUDIO. Pairing (paste QR text or type address+code — no camera
  scanner yet), Home/Remote/Sound Pads screens over the same protocol with
  fingerprint pinning, Microphone as a labelled placeholder. Not compiled
  in the M4 VM (no Java/Android SDK there).
- **Verified in VM:** typecheck exit 0; desktop tests 496 passed
  (470 + 26 new protocol/cert/QR/gating checks and a real-HTTPS pairing
  integration test with negative cases); `electron-vite build` exit 0;
  headless Electron acceptance 25/25 with the simulated phone
  (`tools/companion-sim.mjs`): PIN → Connect Phone → service on (LAN bind
  198.19.0.2:38766 in the VM) → QR pairing → approval → token → status/
  play/pad/count-in/pause/record-start honest no-input error/record-stop/
  stop reaching the engine → replayed QR rejected → Child Mode phone
  indicator → admin IPC locked in Child Mode → revoke → token rejected.
  The VM's host0 address is intercepted by host networking (even plain
  HTTP bound there is unreachable from inside), so the phone flow ran over
  loopback against the same service; the QR in the screenshot decodes to
  the pairing payload (zxing). **Not verified:** real Android phone and
  home Wi-Fi, Android build, Windows firewall prompt, audible pad/remote
  result on hardware.

## Milestone 5 additions (2026-12-28)

- **Desktop-owned pad banks** (`src/main/companion-banks.ts`): built-in
  Drum Kit/808/909 banks (stable IDs, GM pitches, colours) plus custom
  parent banks built from the sample library, persisted in
  `userData/companion-banks.json` (0600). Phone-facing projection carries
  only IDs/labels/colours/`ready|missing`; sample paths stay in the main
  process and are resolved there before a pad event reaches the renderer.
  Parent management lives in Connect Phone → Sound pad banks (create/
  delete bank, library search, add/remove pads) behind the same
  parent-unlocked IPC gate as pairing administration.
- **Protocol:** `GET /v1/banks`, `POST /v1/bank` (per-device selection,
  persisted in the device record, restored on reconnect), pad commands
  `{type:'pad', bankId, padId, velocity?}` with legacy bare-padId
  compatibility; unknown bank/pad 404, missing sample 409, role checks
  unchanged. Status/command responses report `selectedBankId`,
  `padRecording`, `padQuantize`.
- **Pad-event capture** (`components/parent/padRecording.ts`, pure):
  parent toggle + labelled quantize option persisted in
  `companion-pad-settings.json`; drum events → MIDI notes on a kit track,
  sample events → audio clips (real file duration) on a Phone Samples
  track; bank metadata in `project.companionPads` (no secrets, no sample
  paths); one Undo step per event (deep-copied clips keep history
  snapshots intact — regression-tested). Child Mode header shows the
  phone's bank and the pads-recording state.
- **Android:** dynamic Sound Pads screen from the desktop banks (bank
  chooser, coloured grid, missing pads disabled, press flash,
  connection/recording status, reconnect/reload); still uncompiled in
  the VM (no Java/Gradle/Android SDK).
- **Verified in VM:** typecheck exit 0; desktop tests 520 passed
  (496 + 24 new); `electron-vite build` exit 0; headless Electron
  acceptance 35/35 with the simulated phone (custom bank + sample pad,
  recording on, banks download without paths, bank select, sample/drum
  triggers captured as clips/quantized notes, Undo, `.ams` save/reopen,
  export render peak 0.891, unknown bank/pad 404, service off/on
  reconnect restoring bank/settings, Child indicator, revoke 401).
  Pad request→response measured 20.3–33.7 ms on VM loopback including
  sim process start — not a phone/Wi-Fi latency claim. **Not verified:**
  real phone/Wi-Fi, audible result on hardware, Android build, Windows
  firewall.


## Milestone 6 additions (2026-12-28)

- **Phone-microphone protocol** (`src/main/companion-mic.ts`): pure,
  unit-tested framing + jitter buffer. Explicit format mono 48 kHz PCM16,
  20 ms frames; 24-byte header (magic/version/flags/sequence/capture
  timestamp µs/sample count). Transport is one chunked HTTPS POST over
  the M4 companion service — chosen over WSS to reuse fingerprint pinning,
  token auth, roles and revoke with no new dependency; decision and
  limits in `docs/MOBILE_COMPANION.md`.
- **Service endpoints** (`companion.ts`): `POST /v1/mic/start|stream|stop`,
  Microphone-role gated (401/403/400/409), 30 s session-start window,
  30 min stream cap, malformed frame → 400, revoke/service-off cut live
  streams as partial. Jitter buffer in the main process (120 ms target,
  reorder window 8, loss concealment, duplicate/late counting, jitter/
  drift/level/quality stats, measured arrival→release wait). Desktop
  mute drops frames in main; ordered frames reach the renderer over
  parent-independent `companion:mic-event` IPC (source state is visible
  in Child Mode; mute/stop administration stays parent-gated).
- **Renderer source + take capture** (`components/parent/phoneMic.ts`,
  `phoneMicRecording.ts`, `PhoneMicPanel.tsx`): named live source with
  meter/quality/warnings in Connect Phone and Child Vocal Studio;
  monitoring off by default, parent-only. Explicit take capture writes a
  mono 48 kHz WAV through the existing `saveRecording` path and adds a
  clip to a distinct `Phone Microphone · <device>` track
  (`inputSource: companion-microphone`, metadata in
  `project.companionMic`, no secrets); disconnect mid-take keeps a
  labelled partial clip; one Undo step.
- **Android**: AudioRecord mono 48 kHz PCM16, `RECORD_AUDIO` requested
  only on Start in Microphone mode, meter/mute/quality/recording state,
  capture stops when leaving the screen. Still uncompiled in the VM.
- **Verified in VM:** typecheck exit 0; desktop tests 536 passed
  (520 + 16 new); `electron-vite build` exit 0; headless Electron
  acceptance 23/23 with the simulated phone streaming real PCM
  (jitter/reorder/loss/mute, take record/save/reopen/export, Undo,
  partial-on-disconnect, revoke 401). Jitter-buffer arrival→release
  avg 102 ms / max 214 ms on loopback under artificial impairment — a VM
  measurement, not an end-to-end latency claim. **Not verified:** real
  phone/Wi-Fi, audible monitoring, Android build, Windows firewall.

## Slovak localization (2026-12-28, branch `scarlix/slovak-localization`)

- Slovak is the default UI language on first launch; an SK/EN switch in the
  Child header, on the Parent PIN gate and in the Parent header switches
  immediately and persists (`localStorage` key `scarlix-language`, kept
  separate so an upstream persisted default never overrides the Slovak
  first launch; a language actively chosen in upstream Settings is still
  respected).
- Mechanism: the upstream `tr()`/`trf()` tables (`i18n/tr.ts`) gained a
  Slovak table `i18n/ui/sk.json` (559 entries, English text as key,
  English fallback). All ScarLiX M1–M6 strings go through `tr`/`trf`;
  data labels (spaces, pads, presets, routing, roles) stay English in the
  model and are translated at render. `i18n/language.ts` switches i18next,
  the UI store (shell re-render) and storage together;
  `components/child/LanguageSwitch.tsx` is the switch UI.
- Advanced Studio / upstream Settings remain English (no upstream Slovak
  table); Parent home states this in both languages. Track/clip names are
  created in the current language and matched bilingually.
- Tests: key parity scan over the ScarLiX screens + data labels,
  placeholder parity, no empty translations, Slovak default, switch and
  persistence (desktop suite). Headless Electron screenshots
  `docs/assets/scarlix-sk-*.png` / `scarlix-en-*.png`.

## Milestone 7 packaging (2026-12-28)

ScarLiX package identity in `apps/desktop/package.json` (appId
`sk.scarlix.music-studio`, version 0.7.0 over upstream 1.0.204,
per-user NSIS with GPL licence page and EN/SK uninstall prompt that
never deletes projects, Linux AppImage + deb, `LICENSE`/`NOTICE.md`/
parent guide shipped in resources). Upstream publish feed removed and
auto-updates disabled in `src/main/updater.ts` until a ScarLiX release
channel exists. Linux AppImage/deb built in the VM and the AppImage
smoke-tested headless into Slovak Child Mode; Windows NSIS configured
but not built here (Wine/Windows absent — exact Windows procedure in
`docs/BUILD_AND_INSTALL.md`). Backend source ships in resources, AI
engines are a first-run parent choice, JUCE plugin-host binary is not
in the package. Details: `docs/BUILD_AND_INSTALL.md` §Milestone 7,
parent guide `docs/PARENT_GUIDE_SK.md`.
