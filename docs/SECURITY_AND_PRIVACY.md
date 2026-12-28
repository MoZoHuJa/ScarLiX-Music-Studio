# Security and Privacy — Milestone 0 audit notes

Baseline upstream @ `0138eb77877adf341473164fcb3f469d35a8dea1`, GPL-3.0.
Read-only audit; no code executed, no penetration testing performed.

## What upstream already does (by reading)

- Backend local-only: `apps/server/main.py` uvicorn `host="127.0.0.1"`,
  port 38765 (`AMS_PORT`); CORS only `null` (file://) + localhost regex,
  with comment that random websites must not drive the local server.
- MCP endpoint on same localhost backend (`services/mcp_app.py`,
  `api/routes/mcp_server.py`) — powerful agent control of the open project
  via `renderer/src/lib/appBridge.ts`; must be Parent-only/off in Child Mode
  and never LAN-exposed as-is.
- Electron preload bridge `src/preload/index.ts` exposes a named
  `window.api` IPC surface (project/fs/dialog/plugins/engines/models…).
  It is broad (arbitrary path read/write via project/fs IPC) — acceptable
  for a single-user adult DAW, too broad for Child Mode; narrow/validate
  per-mode in Milestone 1, keep renderer without unrestricted Node/fs.
- Privacy per README: no data sent by default except update check
  (GitHub), engine/model downloads (PyPI/Hugging Face) on user install,
  ElevenLabs only with user's own account (vocals sent), AI chat only
  with user's API key (Ollama/local stays local), feedback logs local only.
- Project files `.ams` are plain JSON (`project/format.ts`); VST state is
  base64 inside. No pairing secrets exist yet — keep it that way.

## ScarLiX requirements (spec §12)

Local-first; core record/edit/play/export offline with AI disabled;
no public listener by default; pairing approval on desktop, expiring
codes, crypto-random secret, authenticated+encrypted companion sessions,
revocable devices, rate limits; Android minimal permissions, mic only
when Mic mode chosen, no background capture without visible status;
no automatic cloud upload, no publish/share without parent approval;
no unrestricted phone↔PC file transfer, no remote shell/desktop control;
validate every IPC/network message (schema, unknown commands rejected);
secrets out of logs/projects/source; child-facing errors simple,
diagnostics in Parent Mode; Parent PIN hashed/local or OS boundary,
never hard-coded; AI-generated content distinguishable, never silently
overwrites child's takes; model-output licence limits surfaced to parent.

## Watch items for later milestones

- API keys (Anthropic/OpenAI/ElevenLabs) storage location/protection in
  `src/main/settings.ts` — audit before Child Mode ships.
- Engine/model download integrity (hashes/signatures) in `src/main/engines.ts`,
  `models.ts`, `huggingface.ts`; free-plugin downloads in `free-plugins.ts`.
- Unsigned Windows/macOS installers (SmartScreen/Gatekeeper) — signing is
  a release risk, documented in README code-signing policy.
- Auto-updater (`src/main/updater.ts`, electron-updater, GitHub publish
  config in `apps/desktop/package.json`) must point at ScarLiX releases
  with GPL Corresponding Source, not silently at upstream.


## Milestone 3 additions (2026-12-28)

- Parent Mode gained Audio setup, Plugins & samples and Diagnostics
  screens; all resolve to the PIN gate while locked and cannot be
  preselected from Child Mode (unit + headless tested). Returning to
  Child Mode re-locks.
- Child Sound Lab no longer exposes sample-folder management or
  copy-to-Library (filesystem actions); those are Parent-only.
- Diagnostics are Parent-only, local-only, and secret-redacted
  (`components/parent/diagnostics.ts`: API keys, tokens, passwords,
  Authorization headers, provider key shapes, user names in paths)
  before display, copy or save. The detailed log can be toggled/cleared
  in Parent Mode; nothing is uploaded automatically.
- The input signal test opens the microphone only when a parent starts
  it, shows levels only, records nothing, and stops on leaving the
  screen. Audio settings are validated before persistence/application
  (`audio/audioSettingsModel.ts`).

## Milestone 4 additions (2026-12-28)

- Mobile Companion service is off by default, never auto-starts, binds one
  parent-chosen LAN address (not 0.0.0.0), and speaks HTTPS with a
  per-install self-signed certificate whose SHA-256 fingerprint the phone
  pins from the QR payload. Typed-code pairing cannot pin in advance; the
  phone shows the fingerprint and desktop approval remains the gate.
- Pairing codes/secrets expire in 5 minutes, are single-use and
  rate-limited; approval with per-device roles happens on the desktop.
  Device tokens are random, delivered once, stored only as SHA-256 hashes
  (userData, mode 0600), and revocable with immediate effect. No pairing
  secret or token is written to project files or logs.
- The command set is closed and schema-validated (play/pause/stop/record/
  count-in/pad); unknown commands and commands outside a device's roles
  are rejected. The phone cannot delete projects, change settings or
  access files. Companion administration IPC requires Parent Mode unlocked
  in the main process; Child Mode sees only a connected-phone indicator.
- Android skeleton requests INTERNET + ACCESS_NETWORK_STATE only, no
  microphone permission, cleartext disabled, backups disabled. Token
  storage is app-private SharedPreferences for the skeleton; encrypted
  storage is required before a public release.


## Milestone 6 — phone microphone (2026-12-28)

- Microphone audio is the most sensitive companion data, so it inherits
  the strictest existing gates: service off by default and parent-enabled,
  pairing with parent approval, per-device **Microphone role**, bearer
  token (SHA-256 hash only on disk), pinned-TLS HTTPS on one LAN address,
  instant revoke that also cuts a live stream. Unpaired/no-role/revoked
  streaming is refused (401/403) and covered by tests.
- No background or silent capture: Android requests `RECORD_AUDIO` only
  when the user enters Microphone mode and taps Start, shows a live
  state/meter while streaming, and stops capture when the screen is left;
  the desktop shows the named live source in Parent and Child Mode.
  Recording into a song is a separate explicit desktop action; monitoring
  is off by default (parent-only, feedback-labelled).
- Framed PCM only: strict format negotiation (mono 48 kHz PCM16 20 ms),
  strict frame validation (magic/version/flags/size), one stream per
  device, 30 s session-start window, 30 min cap, malformed input ends the
  stream. Desktop mute drops frames in the main process before the
  renderer. Project files store only source metadata (device label,
  format, time, partial/lost counts) — never tokens or pairing secrets.
- Still open before any public release: encrypted token storage on
  Android (Keystore), real QR scanner, Windows firewall guidance, and
  hardware verification of permission/echo/lock behaviour. The companion
  port must never be exposed to the public internet.
