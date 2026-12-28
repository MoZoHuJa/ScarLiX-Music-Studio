# Upstream Audit — Milestone 0 (ScarLiX Music Studio)

Date: 2026-12-28. Auditor environment: Linux VM, Ubuntu 24.04.5 LTS
(kernel 7.0.0-58-generic x86_64), git 2.43.0, Node v24.22.1, npm 10.9.4,
Python 3.12.3, pip 24.0, CMake 3.28.3, g++ 13.3.0. `pnpm` and `yarn`
were **not** installed in this VM.

## Baseline

- Upstream: https://github.com/pierrecinema/ai-music-studio
- Clone target: `~/workspace/scarlix-music-studio` (did not exist before; nothing overwritten)
- Upstream commit: `0138eb77877adf341473164fcb3f469d35a8dea1`
  (2026-12-28 01:45 +0100, author Pierrecinema, "Merge pull request #501 from pierrecinema/main-anw8a7")
- Branch at clone: `main` tracking `origin/main`; other remote branches seen:
  `demo-vocal-voices`, `fix/singer-whisper-symlinks`, `main-anw8a7`, `promo`.
- Desktop app version in `apps/desktop/package.json`: `1.0.204`.
  Root `package.json` version is `0.1.0` (workspace root, private).
- Working tree was clean immediately after clone (`## main...origin/main`).

## Execution update 2026-12-28 — approved VM run, Milestone 0 verdict: PARTIAL (VM baseline complete)

First pass was read-only (execution-risk block). The user then explicitly
approved running upstream code in this VM, scoped to this checkout: local
branch, dependency install, typecheck/tests/lint, backend `/health`,
headless Electron. No GitHub writes, secrets, AI model downloads, cloud
services or sudo. Results (details in `docs/BUILD_AND_INSTALL.md` and
`docs/TEST_PLAN.md`):

- Branch `scarlix/milestone-0-audit` created; the 7 audit docs live on it.
  No commit: no git identity is configured in this VM
  (`git config user.name/user.email` empty — identity was not invented).
- `pnpm install --frozen-lockfile` (pnpm 10.34.10 via `npx`, corepack is
  absent in this VM): **517 packages, exit 0**. pnpm 10 ignored the
  `electron`/`esbuild` build scripts; esbuild worked via its platform
  package, the Electron binary was fetched by running
  `node node_modules/electron/install.js` manually (exit 0).
- Typecheck `pnpm -r typecheck`: **exit 0**.
- Desktop tests `pnpm --filter desktop test`: **416 passed, 0 failed**.
- Server tests (CI recipe: `requirements-core.txt` + pytest +
  pytest-asyncio in `apps/server/.venv`, then `pytest tests/ -q`):
  **326 passed, 10 skipped** (skips are optional-dependency guards:
  torch/librosa/onnxruntime etc.), exit 0.
- Lint: root `pnpm lint` **fails, exit 1** —
  `ERR_PNPM_RECURSIVE_RUN_NO_SCRIPT`, no workspace package defines `lint`.
  Upstream gap, confirmed by execution. Root `pnpm server` exits 0 but
  matches no package (`apps/server` is not in the pnpm workspace) — dead
  script, confirmed.
- Backend `apps/server/.venv/bin/python main.py`: started on
  `127.0.0.1:38765`, `GET /health` → `{"status":"ok","version":"0.2.0",
  hardware gpu none / cpu / 4 cores}`, `GET /openapi.json` → HTTP 200,
  clean shutdown.
- Desktop build `electron-vite build`: **exit 0** (main 167.73 kB,
  preload 12.31 kB, renderer index 3,963.34 kB; chunk-size/dynamic-import
  warnings only). Windows NSIS / Linux AppImage packaging was NOT built.
- Headless Electron launch under Xvfb (`--no-sandbox --disable-gpu`,
  HOME inside the project): app stayed up, renderer rendered the
  first-run Setup wizard (detected CPU, 8 GB RAM, Python 3.12.3) and,
  after clicking "Set up later" via CDP, the Studio view with
  "Untitled Project" (screenshots: `docs/assets/scarlix-m0-setup-wizard.png`,
  `docs/assets/scarlix-m0-studio.png`). Project IPC write/read
  round-trip via `window.api.project.write/read` verified (213 bytes,
  name/bpm/format read back). With the venv on PATH the app also started
  the backend itself and `/health` answered; the UI footer still showed
  "AI backend offline" at screenshot time — integration state in the UI
  is therefore only partially verified.
- Bugs found by execution: in dev/unpackaged mode
  `apps/desktop/src/main/server-manager.ts` falls back to spawning
  `python` (not `python3`), so on a Linux box without a `python` alias
  the backend fails with `spawn python ENOENT` even though the setup
  wizard finds Python 3.12.3. ALSA sequencer absent in VM
  (`/dev/snd/seq` missing) — no MIDI/audio hardware evidence.

**Verdict:** the Milestone 0 acceptance wording ("unmodified upstream app
can be built and its working baseline is documented") is met for this
Linux VM: install, typecheck, both test suites, backend, build and
headless launch all ran. It remains **partial** against the full M0
bullet list: audible playback, real microphone recording, real MIDI
keyboard, a real export listened back, plugin-host (JUCE) build and
Windows packaging are unverified — they need the target PC/hardware.
The spec §15 gate (audit complete + baseline launched before UI rewrite)
is satisfied; whether Milestone 1 starts before or after a Windows
hardware baseline check is the user's decision.

## License and attribution

- `LICENSE` at repo root: GNU GPL version 3 (29 June 2007), plain GPL-3.0 text.
- Root `package.json`: `"license": "GPL-3.0"`, `"author": "pierrecinema"`.
- `apps/desktop/package.json` build copyright:
  "Copyright © 2026 pierrecinema · GPL-3.0 · github.com/pierrecinema/ai-music-studio".
- `packages/plugin-host/CMakeLists.txt` header: JUCE 7, "GPL-3.0, like the app";
  JUCE is fetched at build time (FetchContent, tag 7.0.12) if `JUCE_DIR` unset.
- Obligations for a ScarLiX derivative: keep `LICENSE` and copyright notices;
  mark modified versions as changed with dates (GPL-3.0 §5a); license the
  whole derivative under GPL-3.0 (§5c); when conveying binaries, provide
  Corresponding Source (§6); Appropriate Legal Notices in the UI (§5d/§0).
  Keep upstream history/attribution; do not relicense.
- Model/output rights are separate from code license: README states
  ACE-Step output may be used commercially, MusicGen/Loops non-commercial
  only; `apps/server/requirements.txt` notes optional muscriptor is
  CC BY-NC 4.0. Parent Mode must surface this; Child Mode must not publish.

## 1. Verified repository map (reading the checkout; execution results above)

```
ai-music-studio/
├── package.json            # workspace root; scripts dev/build/server/lint/typecheck
├── pnpm-workspace.yaml     # packages: apps/desktop, packages/*
├── pnpm-lock.yaml
├── flake.nix, flake.lock, nix/   # NixOS packaging (app, appimage, plugin-host, launcher)
├── apps/
│   ├── desktop/            # Electron + React + TypeScript (electron-vite)
│   │   ├── package.json    # v1.0.204, electron 29.4.6, react 18, zustand, tone
│   │   ├── electron.vite.config.ts, vite.browser.config.ts
│   │   ├── src/main/       # Electron main: index.ts, ipc-handlers.ts, files-ipc.ts,
│   │   │                   #   server-manager.ts, engines.ts, models.ts, plugin-host.ts,
│   │   │                   #   settings.ts, updater.ts, platform.ts, sound-pack.ts …
│   │   ├── src/preload/index.ts   # contextBridge `window.api` IPC surface
│   │   ├── src/renderer/src/
│   │   │   ├── App.tsx             # view routing (switch on ui.store activeView)
│   │   │   ├── components/         # layout/Sidebar.tsx, TopBar.tsx, timeline/, piano-roll/,
│   │   │   │                       #   mixer/, library/, create/, vocal-editor/, my-voice/,
│   │   │   │                       #   instruments/, mastering/, stem-splitter/, settings/ …
│   │   │   ├── stores/             # ui.store.ts, project.store.ts, audio.store.ts,
│   │   │   │                       #   plugins.store.ts, mastering.store.ts, ai.store.ts …
│   │   │   ├── audio/              # engine.ts, transport.ts, recInput.ts, midiRecord.ts,
│   │   │   │                       #   synth.ts, soundbank.ts, fx.ts, output.ts, vst/host.ts+link.ts,
│   │   │   │                       #   master/ (chain, dsp, direct render), dsp/ workers, wav*.ts
│   │   │   ├── midi/               # devices.ts, hardware.ts, launchpad.ts (Web MIDI)
│   │   │   ├── project/            # format.ts (parse .ams), io.ts (save/open/autosave/recent)
│   │   │   ├── lib/                # api.ts (backend client), appBridge.ts (MCP bridge), midiFile.ts …
│   │   │   └── types/index.ts      # Project/Track/Clip/Note/View types
│   │   └── tests/studio.test.ts    # single bundled node test file (esbuild + node)
│   └── server/             # Python FastAPI backend (NOT in pnpm workspace)
│       ├── main.py         # FastAPI app, CORS localhost-only, uvicorn 127.0.0.1:38765 (AMS_PORT)
│       ├── requirements.txt       # full AI stack (demucs, basic-pitch, librosa …; torch manual)
│       ├── requirements-core.txt  # core: fastapi, uvicorn, numpy, scipy, mcp, anthropic, openai …
│       ├── api/routes/     # music_gen, stems, vocal, singer, myvoice, instruments, mastering,
│       │                   #   library, samples, audio_to_midi, ai_chat, vst, mcp_server, system …
│       ├── services/       # ~50 modules: acecpp, elevenlabs, library, samples, master_export,
│       │                   #   hardware_detect, mcp_app, parent_watch, myvoice, revoice …
│       ├── tests/          # ~50 pytest-style test_*.py files
│       └── vendor/soulxsinger/
├── packages/plugin-host/   # JUCE/C++ VST3 (+VST2 via FST headers) host, WebSocket to renderer
│   ├── CMakeLists.txt      # JUCE 7.0.12 FetchContent; optional AMS_FST_DIR, AMS_ASIO_SDK_DIR
│   ├── src/                # Main.cpp, PluginHost.*, WebSocketServer.*, AudioOut.*
│   └── test/               # TestGain/TestSynth/TestArp/TestVst2.cpp, e2e.mjs, e2e-vst2.mjs
├── docs/                   # upstream docs (MANUAL, TESTING, TESTPLAN, AUDIO-PLAN, VST-PLAN …)
└── tools/transcribe-bench/
```

Notes / discrepancies found by reading:

- Spec §4.1 said "Central app routing in `apps/desktop` and `App.tsx`,
  navigation `components/layout/Sidebar.tsx`, UI state `stores/ui.store.ts`" —
  confirmed, with real prefix `apps/desktop/src/renderer/src/`.
- Root script `"server": "pnpm --filter server dev"` but `apps/server` has no
  `package.json` and is not in `pnpm-workspace.yaml` — that script appears broken/stale.
- Root `"lint": "pnpm -r lint"` but `apps/desktop/package.json` defines no
  `lint` script — lint likely fails/no-ops; unverified (not run).
- No `postinstall` script in root or desktop `package.json` (checked before any install).
- README links `docs/CONTRIBUTING.md`, which was not present in the checkout listing.
- Backend binds `127.0.0.1` only (`apps/server/main.py`), CORS restricted to
  `null` origin (file://) and localhost — good local-first baseline.
- MCP server exposed at `http://127.0.0.1:38765/mcp` (README + `services/mcp_app.py`).

## 2. Dependency/build guide

See `docs/BUILD_AND_INSTALL.md`. Status: **executed in this VM** on
2026-12-28 (pnpm install, venv + requirements-core, typecheck, tests,
backend, electron-vite build, headless launch — see verdict above).
Plugin-host CMake build and OS packaging were not executed. Prerequisites per README:
Node 20+, pnpm (via corepack), Python 3.10–3.12 (3.11+ in dev section),
CMake 3.22+ + Ninja + C++17 + ALSA/X11/GTK dev libs for plugin host on Linux.

## 3. Working audio capabilities — evidence level per capability

Execution evidence after the approved run: desktop logic tests
416 passed, server tests 326 passed / 10 skipped, backend `/health` OK,
Electron GUI rendered headless, project IPC write/read round-trip OK.
"Code" = implementation present and read; "Tests pass" = covered by the
executed suites above; audible/hardware behaviour is still unverified.

| Capability | Evidence | Key files |
|---|---|---|
| Project create/save/open (.ams JSON), autosave, recent, missing-file check | Code + tests pass (parseProject) | `project/io.ts`, `project/format.ts`, `stores/project.store.ts` |
| Playback/transport, tempo map, loop, markers | Code + tests pass | `audio/engine.ts`, `audio/transport.ts`, `audio/timemap.ts` |
| Audio recording (arm track, input In1/In2/stereo, count-in, punch, loop comping/takes) | Code + tests pass (recInput, recordingPieces); docs say recording "little tested", no latency correction (`docs/TESTING.md`) | `audio/recInput.ts`, `components/timeline/TrackInput.tsx`, `LiveTake.tsx`, `types/index.ts` (Track.armed/input/takes) |
| MIDI keyboard in, piano roll, MIDI file import/export | Code + tests pass (midiFile, devices) | `midi/hardware.ts`, `midi/devices.ts`, `components/piano-roll/PianoRoll.tsx`, `lib/midiFile.ts` |
| Built-in synth/soundbank (SoundFont packs), drum sounds | Code + tests pass | `audio/synth.ts`, `audio/soundbank.ts`, `src/main/sound-pack.ts` |
| Mixer, sends/returns, automation, undo/redo | Code + tests pass | `components/mixer/Mixer.tsx`, `audio/automation.ts`, `audio/autoWrite.ts` |
| Export audio / mastering render (incl. VST in chain, album) | Code + tests pass (master/*, wavStream) | `components/layout/ExportDialog.tsx`, `audio/master/*`, `services/master_export.py` |
| VST3/VST2 plugin hosting + ASIO (Windows) | Code; e2e scripts exist, not run (JUCE host not built) | `packages/plugin-host/`, `audio/vst/host.ts`, `src/main/plugin-host.ts` |
| AI generation local (ACE-Step etc.), stems, audio→MIDI, vocal/my-voice | Code + server tests pass (mocked/light paths); real generation needs multi-GB engine install, not run | `apps/server/api/routes/*`, `services/*`, `src/main/engines.ts` |
| Library/samples management | Code + tests pass | `components/library/*`, `services/library.py`, `services/samples.py` |

Verified by execution: launch (headless Xvfb, screenshot), project
create-in-UI ("Untitled Project"), project file write/read via IPC,
backend health, build. Still unverified: audible playback, real
microphone recording, real MIDI keyboard, plugin load, export file
listened back, AI generation, Windows/Linux packaging. No real audio
hardware was used; this VM has no sound device (`/dev/snd/seq` absent).

## 4. Incomplete / cloud-dependent features

- Coming soon (dimmed in UI, `App.tsx` renders `ComingSoon`):
  Karaoke Export, Video Composer, Cloud Rendering (Pro).
  Note: `components/karaoke/KaraokeExport.tsx` and
  `components/video-composer/VideoComposer.tsx` exist but are not routed.
- Cloud/optional-online: ElevenLabs online voice (`services/elevenlabs.py`,
  vocals sent to ElevenLabs when user connects own account); AI chat via
  Anthropic/OpenAI/xAI/Gemini API keys (Ollama/local stays local);
  Hugging Face model/LoRA downloads; PyPI engine installs; GitHub update check.
  Core DAW (studio/piano roll/mixer/library) is documented to work without AI/account.
- Experimental per README/docs: Mac Apple-Silicon build (unsigned, AI features
  unchecked on real Mac), ACE-Step variants, Vulkan voice exchange on AMD/Intel,
  Remix on small GPUs, ACE Music app integration (NVIDIA, untested).
- Known limits in `docs/TESTING.md`: recording has no latency correction;
  non-NVIDIA AI generation can take minutes–hours; unsigned Windows installer
  (SmartScreen) and unsigned Mac app; MusicGen instrumental-only, DiffRhythm NVIDIA.
- No Child Mode, Parent Mode, mobile companion, pairing service or Android
  app exists upstream — all are new ScarLiX work (see implementation map).

## 5. Implementation map (exact files/modules to change later — not done in M0)

See `docs/ARCHITECTURE.md` §Implementation map for the full table:
Child Mode shell, Parent Mode, My Songs, Vocal Studio, Keyboard Studio,
Beat Studio, mobile pairing service, Android companion app.

## 6. Risks

See `docs/ARCHITECTURE.md` §Risks and `docs/MOBILE_COMPANION.md`:
audio-engine integration (Web Audio renderer engine + JUCE host over
WebSocket; phone mic must join `recInput`/engine input abstraction, not a
parallel engine), Windows/Linux packaging (unsigned installers, AppImage
FUSE, plugin-host binary in `extraResources`, Python engine bundle),
Android networking (LAN discovery, TLS/pairing, firewall), latency
(no recording latency correction upstream; Wi-Fi jitter; Bluetooth unsuitable).

## Commands actually executed in this audit

First pass (read-only): clone + file inspection as recorded in git
history of this document's first version. Approved execution pass
2026-12-28, all inside this checkout, no sudo/secrets/model downloads:

```
git switch -c scarlix/milestone-0-audit
npx -y pnpm@10 install --frozen-lockfile --store-dir .cache/pnpm-store   # 517 pkgs, exit 0; electron/esbuild build scripts ignored by pnpm 10
node node_modules/electron/install.js                                    # Electron binary, exit 0
npx -y pnpm@10 -r typecheck                                              # exit 0
npx -y pnpm@10 --filter desktop test                                     # 416 passed, 0 failed
npx -y pnpm@10 lint                                                      # exit 1: no lint script in any package
npx -y pnpm@10 server                                                    # exit 0, matches no package (dead script)
cd apps/server && python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-core.txt pytest pytest-asyncio   # exit 0
.venv/bin/python -m pytest tests/ -q                                     # 326 passed, 10 skipped
.venv/bin/python main.py & curl http://127.0.0.1:38765/health            # status ok; /openapi.json 200; clean kill
cd apps/desktop && ../../node_modules/.bin/electron-vite build           # exit 0
xvfb-run -a node_modules/electron/dist/electron apps/desktop --no-sandbox --disable-gpu   # GUI rendered; CDP screenshot + project IPC round-trip
```

Not executed: JUCE plugin-host CMake build, `build` (Windows NSIS),
`build:linux` (AppImage), full `requirements.txt` (AI stack/torch),
any AI model download or cloud call, real audio/MIDI hardware tests.
