# Child Mode UX — Milestones 1–2 implemented (shell + first music workflow)

Status 2026-12-28: Milestone 1 shell on branch `scarlix/milestone-1-shell`,
Milestone 2 first music workflow on `scarlix/milestone-2-first-workflow`,
over upstream `0138eb7`. Verified in the Linux VM only (typecheck, unit
tests, electron-vite build, headless Electron under Xvfb with screenshots
in `docs/assets/scarlix-m1-*.png` and `scarlix-m2-*.png`). No real
hardware (audio interface, microphone, MIDI keyboard, Windows) was tested.

## What the child sees

- The app **always opens in Child Mode**, whatever was persisted last
  session (`stores/ui.store.ts` merge forces `mode:'child'`,
  `parentUnlocked:false`). Dark theme remains the upstream default; the
  light theme still exists in Parent Mode settings.
- Home screen (`components/child/ChildShell.tsx`): “What do you want to
  make today?” with six large cards (min-height 170px), plain labels and
  taglines, colour stripe + icon + text (colour is never the only signal).
- Header on every child screen: ScarLiX branding, current song name and
  state in words (“Saved” / “Not saved yet” / “● Recording…”), big
  Undo / Play-Pause / Stop / Record buttons (≥56px targets, spec minimum
  is 48×48), Home and a clearly marked 🔒 Parent Mode button.
  Play/Stop/Record/Undo call the real upstream engine
  (`audio/engine.ts` `play/pause/stopByChoice`,
  `audio/midiRecord.ts` `startAnyRecording`, `shortcuts/history.ts`).
- No terminal, drivers, network, API keys, model paths or AI chat in
  Child Mode. DAW keyboard shortcuts (delete, record, …) are disabled
  outside Parent Advanced Studio (`shortcuts/useShortcuts.ts`). The MCP
  app bridge (external agent control) only starts after a parent opens
  Advanced Studio; once started it keeps running for the session, as
  upstream designed it — documented limitation.
- The dense upstream Timeline/PianoRoll surfaces are no longer embedded in
  Child Mode (Milestone 2 replaced them with simplified studios); they
  remain in Parent Advanced Studio. Sound Lab still embeds upstream
  `SamplesTab`, including its sample-folder button.

## The six spaces (spec §3) and their real upstream mapping

Mapping is data in `components/child/spaces.ts` and unit-tested. A space
is labelled “Partly ready” when upstream only has part of the idea; the
space itself explains in plain language what works today (spec §13.3, no
mock buttons).

| Space | Surface embedded | State |
|---|---|---|
| My Songs | Panel over `project/io.ts`: current song, rename, Save, New, Open, recent songs; unsaved-work guard (save-first offer); plain track view (mute/solo/volume/position); simple WAV/MP3 export (`renderMix`) with listen-back | ready |
| Vocal Studio | Simplified flow over the real engine (`startRecording`, count-in via `project.countIn`, live level meter, take list with listen/choose/trim); honest microphone status | ready in code; real mic unverified |
| Keyboard Studio | MIDI status (`midi/hardware.ts`), big on-screen piano playing the real synth (`noteOn/noteOff`), recording into the song, simple note-block piano-roll view, sound choice | ready in code; real MIDI keyboard unverified |
| Beat Studio | Six big drum pads (real GM drum synth) + 16-step sequencer; pattern stored as ordinary MIDI notes in a clip, presets, loop, record pads | ready |
| Sound Lab | Upstream `SamplesTab` (preview samples, add to song) | **partial** — sample-folder management button is still visible upstream UI; parent-managed banks come later |
| My Albums | Read-only overview of the real album model (`stores/mastering.store.ts` album title/artist/songs) | **partial** — ordering/export stays in Parent Mode (Mastering) for now; the space says so and offers the Parent Mode button |

## Parent Mode (spec §2.2)

- Entry is gated by a parent-chosen PIN (4–8 digits), set on first entry
  with confirmation. No hard-coded/default PIN anywhere.
- Verification lives in the Electron main process
  (`src/main/parent-pin.ts` + IPC in `src/main/ipc-handlers.ts`, narrow
  preload bridge `window.api.parent`): only a salted **scrypt** hash is
  stored, in `userData/parent-pin.json` (mode 0600). The renderer can
  ask status/set/verify/change but can never read the record. Format is
  re-validated in main; 5 wrong PINs lock verification for 30 s
  (`PinThrottle`); changing the PIN requires the current PIN; a set PIN
  cannot be silently replaced via set-pin.
- Boundary honesty: this is a local UI gate against casual use on the
  same OS account, not protection against someone who can read/write the
  userData folder. A separate OS account is the stronger boundary. The
  Parent home screen says this in plain language.
- Inside (`components/parent/ParentShell.tsx`): Parent home, **Advanced
  Studio** (the complete upstream UI: TopBar, Sidebar, AI chat, all
  views, setup wizard, update toast), **Settings & setup** (existing
  `components/settings/Settings.tsx` with audio/MIDI/plugins/engines/
  models/hardware/MCP tabs), PIN change, and About with GPL-3.0
  attribution to AI Music Studio by pierrecinema.
- “Back to Child Mode” returns without restart and locks Parent Mode
  again; re-entry always asks for the PIN.

## Branding / identity

ScarLiX Music Studio in the window title, document title
(`project/io.ts`), child/parent headers, Advanced Studio TopBar and
status bar (“based on AI Music Studio (GPL-3.0)”), `index.html` title
and electron-builder `productName`/`description`. Upstream author,
homepage and copyright line in `apps/desktop/package.json` are unchanged;
`appId` is unchanged (packaging identity is Milestone 7). Note:
`productName` also names the Electron userData folder in packaged builds,
so ScarLiX settings/PIN live apart from an upstream install's.

## Milestone 2 workflows (2026-12-28)

Pure logic in `components/child/workflow.ts` (unit-tested), UI in
`components/child/ChildStudios.tsx`. Everything runs on the unchanged
upstream engine and `.ams` model — a beat pattern is ordinary MIDI notes
in a clip, so it plays/saves/reopens/exports like piano-roll notes.

- **My Songs**: create/open/save/rename/recent as in M1, plus a guard that
  offers to save before New/Open discards unsaved work, a plain track view
  (kind in words, mute/solo, big volume slider, position "Bar 3, beat 2",
  back-to-start) and **Make a music file**: WAV/MP3 via the existing
  `renderMix` pipeline (16-bit, normalised), plain result message,
  listen-back via `previewSample`, no external sharing. MP3 without ffmpeg
  falls back to WAV with an honest note (same as upstream dialog).
- **Vocal Studio**: microphone status in plain words (found / none found /
  none chosen — setup stays Parent Mode), one-tap voice track, count-in
  toggle (1 bar), big Record/Stop over `startRecording`, live level meter
  from `liveRecording()`, take list (playing take marked, lane takes can be
  chosen via `promoteTake`, listen from the take start, cut start/end by
  half a beat — file untouched, Undo restores). Nothing auto-deletes takes.
- **Keyboard Studio**: honest MIDI status (connected device names / none /
  Web MIDI unavailable), two-octave on-screen piano (octave shift) playing
  the real synth through `noteOn/noteOff`, sound choice (piano/soft/lead/
  guitar timbres), Record my playing over `startMidiRecording`, simple
  note-block piano-roll view. A connected MIDI keyboard records the same way.
- **Beat Studio**: six pads (kick/snare/clap/hi-hat/open hat/crash, GM
  pitches) previewing the real drum synth, kit choice (drum kit/808/909),
  16-step sequencer with playhead highlight, three starter presets,
  clear-with-confirm, loop-the-beat toggle, make-it-longer (duplicate clip),
  and Record my pads into the pattern clip. "Partly ready" removed.

Verified headless in the VM (28/28 checks): rock preset loaded (13 steps),
4 keyboard notes recorded from on-screen keys, both sources played together
(position advanced), vocal record attempt failed honestly (no input device
in VM), rename + autosave `.ams` parsed back with Beat (13 notes) +
Keyboard (4 notes) + My Voice tracks, and the parsed project rendered
through real `renderMix` to a 6.00 s stereo WAV (peak 0.891, RMS 0.062).
Native save/export dialogs could not be driven headless (frozen preload
bridge; GTK dialog is outside CDP), so the dialog click itself and the
final IPC write are unverified in the VM — the export panel calls the same
`renderMix` + `exporter.write` as the upstream dialog.

## Not done yet (by design)

Album ordering/export in Child Mode (still partly ready); mobile
companion (Milestones 4–6); packaging
(Milestone 7); Slovak UI language (upstream has 8 languages, Slovak not
among them; new shell strings are plain English for now).


## Milestone 3 Parent setup (2026-12-28)

Parent home gained three cards, all behind the PIN; Child Mode gained
nothing technical — in fact Sound Lab lost its parent controls.

- **Audio setup**: driver (system or ASIO/host), input/output device from
  the real list, honest warnings when no device exists or the chosen one
  is disconnected, microphone-permission state, "Where is the microphone
  plugged in?" routing (Input 1 / Input 2 / stereo, applied to the song's
  voice/audio tracks and saved as the parent default), a two-channel
  input signal meter that opens the microphone only when started, a quiet
  test tone, and sample rate / buffer / driver-error compensation with
  plain latency explanations. Settings persist and apply immediately;
  rate/buffer changes rebuild live playback (brief pause, no restart).
- **Plugins & samples**: the existing plugin folders/search/host state and
  sample-folder management, moved behind the PIN. Child Sound Lab can
  listen and add samples to the song only — no Add folder, no remove, no
  copy-to-Library, no filesystem browsing.
- **Diagnostics**: app/upstream versions, OS/Electron, backend health,
  audio/MIDI devices, project and recent paths, plugin/sample state and
  the last logs. Secrets are redacted before display/copy/save; nothing
  is sent automatically. Not reachable from Child Mode (navigation,
  shortcuts and persisted state all resolve to Child or the PIN gate).

## Slovak localization (2026-12-28, branch `scarlix/slovak-localization`)

Slovak is the **main/default language**: on first launch the whole ScarLiX
interface is Slovak (the app is made for a Slovak child first). An
**SK Slovenčina / EN English** switch sits in the Child Mode header, on the
Parent PIN gate and in the Parent Mode header; switching applies
immediately without a restart and persists across restarts
(`scarlix-language` in localStorage, `i18n/language.ts`). Slovak also
appears first in Settings → Language.

- Translated: everything ScarLiX added in Milestones 1–6 — Child Mode home
  and the six spaces (Moje pesničky, Spevácke štúdio, Klávesové štúdio,
  Štúdio rytmu, Laboratórium zvukov, Moje albumy), transport
  (Prehrať/Pauza/Stop/Nahrať/Späť), My Songs, Vocal/Keyboard/Beat studios,
  export flow, Parent PIN gate and home, Audio setup, Plugins & samples,
  Diagnostics (including the report text), Connect Phone, pad banks and
  the phone-microphone panel, plus child/parent error and status messages
  (main-process errors are translated at display). New track/clip names are
  created in the current language (Môj hlas, Rytmus z telefónu, …) and
  matching accepts both languages, so older projects keep working.
- User content (song, track and bank names) is never translated.
- Advanced Studio and the upstream Settings screens keep the upstream
  English interface (no Slovak table upstream); Parent home says so in one
  sentence in both languages. The Sound Lab sample list and the status bar
  strings that pass through upstream `tr()` are translated too.
- Implementation reuses the upstream `tr()`/`trf()` mechanism (English text
  is the key) with a Slovak table in `i18n/ui/sk.json` (559 entries);
  missing keys fall back to English. A unit test scans every `tr()`/`trf()`
  string in the ScarLiX screens plus the data labels (spaces, pads,
  presets) and fails if a Slovak translation or a `{placeholder}` is
  missing, and covers the Slovak default, switching and persistence.
- Child wording choices: Play/Pause/Record/Undo are translated
  (Prehrať/Pauza/Nahrať/Späť), Stop stays Stop, established terms
  (hi-hat, crash, sample, buffer, jitter) stay as musicians use them.
- Verified in the VM: typecheck, desktop tests, electron-vite build,
  headless Electron screenshots in Slovak
  (`docs/assets/scarlix-sk-*.png`) and after switching to English
  (`docs/assets/scarlix-en-*.png`), and relaunch persistence in both
  directions. Real hardware/Windows still unverified.
