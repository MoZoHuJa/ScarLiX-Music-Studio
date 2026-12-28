# Build and Install — verified guide status (Milestone 0)

Baseline commit `0138eb77877adf341473164fcb3f469d35a8dea1`, desktop v1.0.204.
Audit VM: Ubuntu 24.04.5 LTS x86_64, git 2.43.0, Node v24.22.1, npm 10.9.4,
Python 3.12.3, CMake 3.28.3, g++ 13.3.0; **pnpm not installed**.

> ✅ EXECUTED 2026-12-28 in this VM after explicit user approval
> (scoped: this checkout only, no sudo/secrets/model downloads/cloud).
> Verified: `pnpm install --frozen-lockfile` (pnpm 10.34.10 via `npx -y
> pnpm@10`, corepack absent here) — 517 packages, exit 0, but pnpm 10
> ignored `electron`/`esbuild` build scripts; run
> `node node_modules/electron/install.js` once to fetch the Electron
> binary (esbuild works via its platform package). Python:
> `python3 -m venv apps/server/.venv` +
> `pip install -r requirements-core.txt pytest pytest-asyncio` — exit 0.
> Typecheck exit 0; desktop tests 416 passed; server pytest
> 326 passed / 10 skipped; backend `/health` OK on 127.0.0.1:38765;
> `electron-vite build` exit 0; headless Electron under Xvfb rendered
> Setup wizard + Studio (screenshot). Full `requirements.txt`
> (demucs/torch stack), JUCE plugin-host build and NSIS/AppImage
> packaging were NOT executed. No `postinstall` in root/desktop
> package.json (read before install). Dev-mode backend spawn uses
> `python`, not `python3` (`server-manager.ts`) — on Linux put a venv
> with a `python` binary on PATH or the backend fails `spawn python
> ENOENT`.

## Prerequisites (README)

- Node.js 20+ and pnpm (`corepack enable` picks the pinned version on Linux)
- Python 3.10–3.12 (dev section says 3.11+; backend/AI engines)
- CMake 3.22+, Ninja, C++17 compiler — only for JUCE plugin host
- Linux system libs (Debian/Ubuntu names): `build-essential pkg-config
  libasound2-dev libx11-dev libxrandr-dev libxinerama-dev libxcursor-dev
  libxcomposite-dev libfreetype-dev libfontconfig1-dev libgl1-mesa-dev
  libgtk-3-dev`
- JUCE 7.x auto-downloaded by CMake (FetchContent tag 7.0.12 in
  `packages/plugin-host/CMakeLists.txt`); VST2 needs FST headers
  (`-DAMS_FST_DIR=...`), ASIO needs Steinberg ASIO SDK (`-DAMS_ASIO_SDK_DIR=...`)

## Documented workflow (executed as noted above; full AI stack not installed)

```bash
# 1. Node dependencies (workspace: apps/desktop + packages/*)
pnpm install

# 2. Python backend env
cd apps/server
python -m venv .venv
# Windows: .venv\Scripts\activate   |   Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt        # full; requirements-core.txt is the core subset
python main.py                          # FastAPI on 127.0.0.1:38765 (AMS_PORT overrides)

# 3. Desktop app (another terminal, repo root)
pnpm dev                                # electron-vite dev via pnpm --filter desktop dev
```

Linux packaging (README): build plugin host first if VST wanted, then

```bash
cmake -S packages/plugin-host -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DAMS_BUILD_TEST_PLUGIN=ON
cmake --build build -j$(nproc)
mkdir -p packages/plugin-host/dist
cp build/AMSPluginHost_artefacts/Release/ams-plugin-host packages/plugin-host/dist/
pnpm install
cd apps/desktop && pnpm typecheck && pnpm test && pnpm build:linux   # AppImage -> ../../dist
```

Run AppImage: `./dist/AIMusicStudio-<version>.AppImage`
(`--appimage-extract-and-run` without FUSE2). App starts backend + plugin
host itself; first start setup assistant installs AI engines into
`~/.config/desktop/engines`; logs in `~/.config/desktop/logs`.
NixOS: `nix build .#` (`flake.nix`).

Windows: `pnpm build` in desktop = electron-vite build + electron-builder
`--win nsis` (unsigned installer; SmartScreen warning documented in README).
End users: download `AIMusicStudio-Setup-<version>.exe` from GitHub releases.
Mac (Apple Silicon, test, unsigned): `.pkg`/`.dmg` from releases.

## Scripts that exist (read from package.json)

- Root: `dev`, `build` (desktop Windows build), `server`, `lint`, `typecheck`
- Desktop: `dev`, `build`, `build:linux`, `preview`, `preview:browser`,
  `test` (esbuild bundle `tests/studio.test.ts` + node), `typecheck`
  (tsc node + renderer configs)
- Confirmed broken/stale by execution 2026-12-28: root `server` =
  `pnpm --filter server dev` matches no package (`apps/server` has no
  package.json, not in `pnpm-workspace.yaml`) and exits 0 doing nothing;
  root `lint` = `pnpm -r lint` fails exit 1
  (`ERR_PNPM_RECURSIVE_RUN_NO_SCRIPT`) — no lint script exists. Lint does
  not pass; there is no lint.

## Headless VM limitations

Verified headless 2026-12-28: Xvfb Electron launch, Setup wizard and
Studio rendering (CDP screenshot), project IPC write/read, backend
`/health`, typecheck, both test suites, electron-vite build. Still not
verifiable here: audible playback, microphone recording, MIDI hardware,
plugin load, export listened back — no sound device in this VM
(`/dev/snd/seq` absent, ALSA errors in launch log). That proof needs a
real Windows/Linux desktop with the target interface/keyboard.

## Milestone 7 packaging (2026-12-28, branch `scarlix/milestone-7-packaging`)

ScarLiX package identity (electron-builder config in
`apps/desktop/package.json`): productName **ScarLiX Music Studio**,
appId `sk.scarlix.music-studio`, version **0.7.0** (based on upstream
desktop 1.0.204 @ `0138eb7`), upstream icon retained, `.ams` file
association renamed, copyright keeps pierrecinema + GPL-3.0.
`LICENSE`, `NOTICE.md` (attribution, change list, GPL-3.0 §6 source
offer, unsigned warning) and `docs/PARENT_GUIDE_SK.md` are shipped in
the package `resources/`. The upstream GitHub `publish` feed was
removed and automatic updates are disabled in code
(`src/main/updater.ts`) — a ScarLiX install must never auto-update
into an upstream build; updates are manual installs over the old
version, preserving userData/projects. All packages are **unsigned**
(no certificate); SmartScreen warnings are honest, verify SHA-256.

### Windows (NSIS) — configured, not built in this VM

- Per-user install by default (`perMachine: false`, elevation allowed
  if the user chooses all-users), desktop + Start-menu shortcuts named
  "ScarLiX Music Studio", GPL-3.0 licence page, artifact
  `ScarLiXMusicStudio-Setup-0.7.0.exe`.
- `deleteAppDataOnUninstall: false`; `resources/installer.nsh` keeps
  the upstream logic with ScarLiX branding and an EN/SK prompt:
  uninstall asks (default No) before removing AI engines/models/
  settings, and **never deletes songs/projects**. Upgrades preserve
  userData (Electron folder name `desktop`, unchanged from upstream —
  verified in the packaged Linux build, `~/.config/desktop`).
- VM attempt `electron-builder --win nsis` reached packaging and then
  failed with `wine is required` (no Wine/Windows in this VM, also
  with `signAndEditExecutable=false` at the uninstaller step). No
  `.exe` was produced here.
- On a Windows 11 PC with Node 20+ and pnpm:
  `pnpm install`, build the plugin host first if VST hosting is
  wanted (CMake, see above; ASIO needs the Steinberg SDK), then
  `cd apps/desktop && pnpm build` → `dist/ScarLiXMusicStudio-Setup-0.7.0.exe`.
  Then verify on a clean Windows 11 machine: install (SmartScreen),
  launch into Slovak Child Mode, set PIN, audio setup with the real
  interface, record, save, export, phone pairing + firewall prompt
  (private networks, port 38766), upgrade over the previous version,
  uninstall keeping projects. None of that is verified yet.

### Linux — built and smoke-tested in this VM

- `electron-vite build` + `electron-builder --linux AppImage deb`
  produced `dist/ScarLiXMusicStudio-0.7.0.AppImage` and
  `dist/ScarLiXMusicStudio-0.7.0.deb` (package name
  `scarlix-music-studio`, executable `scarlix-music-studio`).
  Sizes/SHA-256 are in the Milestone 7 report; recompute after any
  rebuild. Note: `/tmp` in this VM is a 512 MB tmpfs — set `TMPDIR`
  to a disk folder for the deb/fpm step.
- Smoke test (Xvfb, throwaway HOME): the AppImage
  (`--appimage-extract-and-run --no-sandbox`) launched into Slovak
  Child Mode ("Moje pesničky", SK/EN switch, title "ScarLiX Music
  Studio"), project write/read round-trip via IPC OK, screenshot
  `docs/assets/scarlix-m7-appimage-sk.png`. Audible playback,
  recording, MIDI and a real desktop session remain unverified.
- The deb was built but not installed in this VM (no sudo scope).

### Backend / runtime in the package

- The Python backend source ships in `resources/server` (tests and
  `.venv` excluded). No Python is needed for the core studio:
  recording, playback, pads, phone companion and export work without
  AI and without internet. Optional AI engines (Python 3.11 +
  packages/models, several GB, downloaded) are installed by the
  first-run setup assistant in Parent Mode → Advanced Studio;
  "Studio only" installs nothing. Parent checklist is on the Parent
  home screen (Slovak/English).
- The JUCE plugin host binary is **not** in this package
  (`packages/plugin-host/dist` contains only a README; the binary is
  built per-OS with CMake — on Windows the release workflow builds
  `ams-plugin-host.exe` first). Without it, VST hosting/ASIO via the
  host is unavailable; the built-in engine is unaffected. Build it
  before packaging if VST support is required (see Linux packaging
  commands above; Windows needs the ASIO SDK for ASIO).

### Companion

Android install/pairing guide (EN + SK) and build requirements
(JDK 17, Android SDK 34, Gradle 8.7, AGP 8.5.2, Kotlin 2.0.20) are in
`docs/MOBILE_COMPANION.md` §"Companion install & pairing guide" and
`docs/PARENT_GUIDE_SK.md`. No APK was built in this VM.
