# ScarLiX Companion (Android)

Milestones 4–6 skeleton: pair an Android phone with the desktop studio on the
home Wi-Fi and use it as a **remote control**, **sound-pad player** and
**extra microphone**.
The desktop remains the master host; the phone never holds projects.

## What works in this skeleton

- Pairing by pasting the QR payload text (`scarlix://pair?...`) or typing
  the studio address + 6-digit code, with parent approval on the desktop.
- HTTPS to the desktop companion service with SHA-256 fingerprint pinning
  (from the QR payload, or learned on first contact for typed-code pairing).
- Home screen with Microphone / Sound Pads / Remote Control.
- Remote: Play / Pause / Stop / Record / Stop recording / Count-in, with
  song name and playing/recording/armed status polled from the studio.
- Sound Pads: desktop-owned pad banks downloaded from the studio (built-in
  Drum Kit / 808 / 909 plus parent-built sample banks), bank chooser,
  coloured pad grid with press feedback, missing samples disabled, and
  connection / pads-recording status. Taps send trigger events; sounds
  play on the desktop and can be recorded into the song there. The chosen
  bank is remembered by the desktop across reconnects; Reconnect/reload
  re-fetches banks with the same pairing token.
- Microphone (needs the Microphone role): native `AudioRecord` capture,
  mono 48 kHz PCM16 in framed 20 ms packets streamed over the same
  pinned-TLS HTTPS connection. `RECORD_AUDIO` is requested only when you
  tap Start in Microphone mode; large level meter, mute/unmute (silence
  frames, visible on both ends), live/quality/recording state from the
  studio, monitoring off by default. Leaving the screen stops capture —
  no background recording.
- Unpair (forgets the token on the phone; a parent can also revoke on the
  desktop, which works immediately).

## Honest limitations

- **No camera QR scanner yet** — paste the QR text or type address + code.
- The device token is stored in app-private `SharedPreferences`. Before a
  public release, move it to encrypted storage (Android Keystore /
  EncryptedSharedPreferences) and add a real QR scanner.
- Status is polled over HTTPS rather than a persistent WebSocket; command
  latency on a home LAN is one request per tap.

## Permissions

`INTERNET`, `ACCESS_NETWORK_STATE`, and `RECORD_AUDIO` (runtime-requested
only on Start in Microphone mode). Cleartext traffic is disabled.

## Building

Requires JDK 17, Android SDK 34 and Gradle 8.7 (wrapper properties are
included; the wrapper jar is not committed in this skeleton). The
development VM for Milestones 4–6 had no Java/Android SDK, so **this code has
not been compiled or run on a phone yet** — the protocol it speaks was
verified against the desktop service with `tools/companion-sim.mjs` and
the desktop test suite.

```sh
cd apps/companion-android
gradle :app:assembleDebug   # or ./gradlew once the wrapper jar is added
```
