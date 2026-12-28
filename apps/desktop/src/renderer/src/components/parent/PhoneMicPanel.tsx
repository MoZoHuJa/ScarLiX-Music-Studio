// Phone-microphone source panel (Milestone 6, spec §6.1/§6.4): the paired
// phone appears as a named input source with a live meter, connection
// quality and honest warnings. Used in Parent Mode → Connect Phone (full
// controls: desktop mute, monitoring, stop stream) and in Child Mode →
// Vocal Studio (simple wording, record a take). Monitoring is off by
// default; recording a take is always an explicit button press.
import React, { useEffect, useState } from 'react'
import {
  finishPhoneMicCapture, phoneMicMonitoring, phoneMicRecording, phoneMicSources,
  setPhoneMicMonitoring, startPhoneMicCapture, subscribePhoneMic
} from './phoneMic'
import { tr, trf } from '../../i18n/tr'

function usePhoneMicTick(): void {
  const [, setTick] = useState(0)
  useEffect(() => subscribePhoneMic(() => setTick((n) => n + 1)), [])
}

const qualityLabel = (quality: string): string => tr({
  good: '🟢 Connection good',
  weak: '🟡 Connection shaky',
  poor: '🔴 Connection weak',
  silent: '⚪ Waiting for sound…'
}[quality] ?? quality)

export function PhoneMicPanel({ parent }: { parent: boolean }): React.ReactElement {
  usePhoneMicTick()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const sources = phoneMicSources()
  const recording = phoneMicRecording()
  const api = window.api.companion

  const act = async (run: () => Promise<{ ok: boolean; error?: string }>): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      const result = await run()
      setMessage(result.ok ? null : result.error ? tr(result.error) : tr('That did not work. Try again.'))
    } catch {
      setMessage(tr('That did not work. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="child-section" aria-label={tr('Phone microphone')}>
      <h2>{tr('🎤 Phone microphone')}</h2>
      {sources.length === 0 ? (
        <p>
          {parent
            ? tr('No phone microphone has streamed yet. Pair a phone with the Microphone role above, then open Microphone in the ScarLiX Companion app and tap “Start microphone”. The phone asks for microphone permission only then, and shows a live status while it streams.')
            : tr('A grown-up can connect a phone as an extra microphone in Parent Mode → Connect Phone. When it is live, it will appear here and you can record it into your song.')}
        </p>
      ) : sources.map((source) => (
        <div key={source.deviceId} style={{ marginTop: 12 }}>
          <p role="status">
            <strong>{source.streaming ? '🟢' : '⚪'} {trf('{name} microphone', { name: source.deviceName })}</strong>
            {source.streaming
              ? trf(' · live · {quality}', { quality: qualityLabel(source.quality) }) +
                (source.phoneMuted ? tr(' · 🔇 muted on the phone') : '')
              : tr(' · not streaming')}
            {recording && source.streaming ? tr(' · ● recording into the song') : ''}
          </p>
          {source.streaming && (
            <div className="child-meter" role="status" aria-label={trf('Phone microphone level from {name}', { name: source.deviceName })}>
              <span>{tr('Level')}</span>
              <div className="child-meter-bar">
                <div style={{ width: `${Math.round(Math.min(1, source.levelPeak) * 100)}%` }} />
              </div>
            </div>
          )}
          {source.warning && source.streaming && (
            <p className="child-message child-message-error" role="alert">⚠️ {tr(source.warning)}</p>
          )}
          {parent && source.streaming && (
            <p>
              {trf('Mono 48 kHz PCM · jitter {jitter} ms · lost frames {lost} · added buffer latency ≈{latency} ms (home-recording latency, not live-monitoring grade).', {
                jitter: source.jitterMs.toFixed(1), lost: source.lostFrames, latency: source.bufferedLatencyMs
              })}
            </p>
          )}
          {source.lastMessage && <p role="status">{tr(source.lastMessage)}</p>}
          <div className="child-row">
            {source.streaming && !recording && (
              <button
                type="button"
                className="child-btn child-btn-record"
                disabled={busy}
                onClick={() => void act(async () => startPhoneMicCapture(source.deviceId))}
              >
                {tr('● Record phone microphone')}
              </button>
            )}
            {recording && (
              <button
                type="button"
                className="child-btn child-btn-record recording"
                disabled={busy}
                onClick={() => void act(async () => finishPhoneMicCapture(false))}
              >
                {tr('⏹ Stop and add to song')}
              </button>
            )}
            {parent && source.streaming && api && (
              <>
                <button
                  type="button"
                  className="child-btn"
                  disabled={busy}
                  onClick={() => void act(async () => {
                    const state = await api.adminState()
                    const current = state.ok
                      ? state.state.micSources.find((s) => s.deviceId === source.deviceId)
                      : undefined
                    return api.setMicDesktopMuted(source.deviceId, !(current?.desktopMuted ?? false))
                  })}
                >
                  {tr('🔇 Mute on this computer')}
                </button>
                <button
                  type="button"
                  className="child-btn"
                  aria-pressed={phoneMicMonitoring()}
                  disabled={busy}
                  onClick={() => setPhoneMicMonitoring(!phoneMicMonitoring())}
                >
                  {phoneMicMonitoring()
                    ? tr('🔊 Monitoring: ON (careful — feedback!)')
                    : tr('🔇 Monitoring: OFF')}
                </button>
                <button
                  type="button"
                  className="child-btn"
                  disabled={busy}
                  onClick={() => void act(() => api.stopMicStream(source.deviceId))}
                >
                  {tr('Stop phone microphone')}
                </button>
              </>
            )}
          </div>
        </div>
      ))}
      {parent && (
        <p>{tr('Monitoring stays off unless you turn it on — hearing the phone microphone through the studio speakers can cause feedback. A take is recorded only while “Record phone microphone” is running; if the connection drops mid-take, the partial take is kept and labelled. Nothing is captured in the background.')}</p>
      )}
      {message && <p className="child-message child-message-error" role="alert">{message}</p>}
    </section>
  )
}
