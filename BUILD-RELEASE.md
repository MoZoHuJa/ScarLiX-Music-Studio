# ScarLiX Music Studio – Stable Build Notes

This branch contains the build-stability fixes used to produce the verified Windows and Android artifacts.

## Windows fixes

- The desktop test command now invokes the workspace-local `esbuild` via `pnpm exec`.
- `esbuild@0.21.5` is now declared directly in `apps/desktop/devDependencies`; it is no longer assumed to be available transitively through Vite.
- Windows NSIS packaging disables `signAndEditExecutable`. This avoids the access-denied failure seen when electron-builder tries to rewrite Electron binaries in a managed Windows environment.
- Added reproducible scripts:
  - `pnpm --filter desktop build:installer:stable`
  - `pnpm --filter desktop build:portable`
- Both scripts write to a clean `dist-release` directory instead of reusing a locked/stale `dist` directory.

## Verified build environment

- Windows 10/11 x64
- Node.js with pnpm
- Electron 29.4.6
- electron-builder 24.x
- JDK 17 for the Android project
- Android SDK Platform 34 / Build-Tools 34
- Gradle 8.7

## Commands

```powershell
pnpm install --frozen-lockfile
pnpm --filter desktop test
pnpm --filter desktop exec electron-vite build
pnpm --filter desktop build:installer:stable
pnpm --filter desktop build:portable
```

Android:

```powershell
$env:JAVA_HOME='C:\Program Files\Eclipse Adoptium\jdk-17.0.21.10002-hotspot'
$env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT=$env:ANDROID_HOME
gradle.bat :app:assembleDebug --no-daemon
```

Run the Android command from `apps/companion-android`.

## Test result from the repair session

The desktop test runner now starts correctly and executes the suite. It reported:

- 540 tests passed
- 3 tests failed

The remaining failures are existing behavioral test failures in plugin-folder path handling and microphone garbage-frame handling; they are separate from the missing-esbuild/build-startup problem and should be addressed in a follow-up test-fix change.

## Important packaging note

The portable Windows build must be distributed as the complete portable directory or as a ZIP archive. The main Electron executable cannot be copied on its own.

The Windows installer is unsigned. Windows SmartScreen may show a first-run warning; the user must select **More info** and then **Run anyway**.

## Verification status

The following artifacts were produced and hash-verified during the repair session:

- Windows installer: `ScarLiXMusicStudio-Setup-0.7.0.exe`
- Windows portable archive: `ScarLiXMusicStudio-Portable-0.7.0.zip`
- Android debug APK: `ScarLiXCompanion-debug.apk`

The desktop application was launched successfully from the unpacked build. The Android APK completed a successful Gradle build. Physical Android pairing and hardware testing with the Arturia MiniFuse 4, microphone, and MIDI keyboard remain the next validation steps.
