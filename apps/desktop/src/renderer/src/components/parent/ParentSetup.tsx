// ScarLiX Parent Mode setup screens (Milestone 3, spec §2.2/§10 M3):
// Audio setup, Plugins & samples, Diagnostics. Everything here is behind
// the parent PIN (ParentShell is only rendered unlocked) and reuses the
// real upstream engine paths — audio/output.ts device settings (persisted,
// validated in audioSettingsModel.ts), the JUCE plugin host section from
// Settings → Audio, PluginsTab, SamplesTab folder management and the
// existing diag log IPC. No mock controls: what the engine or this
// computer cannot do is said out loud (e.g. no audio device in a VM).
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  audioSettings, hostDevice, inputConstraints, listDevices, onAudioSettings,
  onHostDevice, setAudioSettings, testTone, type Devices
} from '../../audio/output'
import {
  AUDIO_BUFFERS, AUDIO_SAMPLE_RATES, INPUT_ROUTINGS, bufferLatencyMs,
  parseInputRouting, type InputRouting
} from '../../audio/audioSettingsModel'
import { liveContext } from '../../audio/engine'
import { useProjectStore } from '../../stores/project.store'
import { usePluginsStore } from '../../stores/plugins.store'
import { useMidiHw } from '../../midi/hardware'
import { api } from '../../lib/api'
import { recentProjects } from '../../project/io'
import { diagIsOn, flushDiag, setDiag } from '../../lib/diagLog'
import { HostDeviceSection } from '../settings/AudioTab'
import { PluginsTab } from '../settings/PluginsTab'
import { SamplesTab } from '../library/SamplesTab'
import {
  buildDiagnosticsReport, micPermissionLabel, redactSecrets, type MicPermission
} from './diagnostics'
import { tr, trf } from '../../i18n/tr'

const ROUTING_KEY = 'scarlix-input-routing'

const deviceName = (d: MediaDeviceInfo, i: number, kind: 'Input' | 'Output'): string =>
  d.label || trf('{kind} device {n} (name appears after microphone permission)', { kind: tr(kind), n: i + 1 })

// ── Audio setup ──────────────────────────────────────────────────────────────

function InputMeter({ routing }: { routing: InputRouting }): React.ReactElement {
  const [running, setRunning] = useState(false)
  const [levels, setLevels] = useState<[number, number]>([0, 0])
  const [error, setError] = useState<string | null>(null)
  const [streamInfo, setStreamInfo] = useState<string | null>(null)
  const stopRef = useRef<(() => void) | null>(null)

  const stop = useCallback((): void => {
    stopRef.current?.()
    stopRef.current = null
    setRunning(false)
    setLevels([0, 0])
  }, [])

  useEffect(() => stop, [stop])

  const start = async (): Promise<void> => {
    setError(null)
    if (audioSettings().inputId === 'none') {
      setError(tr('No input is chosen above (“No input”), so there is nothing to test. Choose an input device first.'))
      return
    }
    try {
      // only now is the microphone opened (spec §12: permission when needed)
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { ...inputConstraints(), channelCount: { ideal: 2 } }
      })
      const track = stream.getAudioTracks()[0]
      const settings = track?.getSettings()
      setStreamInfo(
        trf('Listening to “{name}”', { name: track?.label || tr('chosen input') }) +
        (settings?.sampleRate ? trf(' at {rate} Hz', { rate: settings.sampleRate.toLocaleString() }) : '') +
        (settings?.channelCount
          ? trf(settings.channelCount === 1 ? ', {count} channel' : ', {count} channels', { count: settings.channelCount })
          : '') +
        tr('. Nothing is recorded. Speak or play — the bar for the routed input should move.')
      )
      const ctx = liveContext()
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {})
      const src = ctx.createMediaStreamSource(stream)
      const splitter = ctx.createChannelSplitter(2)
      const analysers = [ctx.createAnalyser(), ctx.createAnalyser()]
      analysers.forEach((a) => { a.fftSize = 2048 })
      src.connect(splitter)
      splitter.connect(analysers[0], 0)
      try { splitter.connect(analysers[1], 1) } catch { /* mono device: channel 2 stays silent */ }
      const data = new Float32Array(2048)
      const timer = window.setInterval(() => {
        const peak = analysers.map((a) => {
          a.getFloatTimeDomainData(data)
          let m = 0
          for (let i = 0; i < data.length; i++) m = Math.max(m, Math.abs(data[i]))
          return Math.min(1, m)
        }) as [number, number]
        setLevels(peak)
      }, 100)
      stopRef.current = () => {
        window.clearInterval(timer)
        stream.getTracks().forEach((t) => t.stop())
        try { src.disconnect(); splitter.disconnect() } catch { /* already gone */ }
      }
      setRunning(true)
    } catch (e) {
      const name = (e as Error).name
      setError(
        name === 'NotAllowedError'
          ? tr('The operating system blocked microphone access. Allow microphone access for desktop apps in the system privacy settings, then test again.')
          : name === 'NotFoundError'
            ? tr('No input device was found. Connect the audio interface or microphone, then refresh the device list above.')
            : trf('The input could not be opened: {message}', { message: (e as Error).message })
      )
    }
  }

  const bar = (label: string, level: number, routed: boolean): React.ReactElement => (
    <div className="parent-meter-row">
      <span className="parent-meter-label">{routed ? trf('{label} ● routed', { label }) : label}</span>
      <div className="parent-meter" role="meter" aria-label={trf('{label} level', { label })}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
        <div className={`parent-meter-fill${level > 0.9 ? ' hot' : ''}`}
          style={{ width: `${Math.round(level * 100)}%` }} />
      </div>
      <span className="parent-meter-value">{running ? `${Math.round(level * 100)}%` : '—'}</span>
    </div>
  )

  return (
    <section className="child-section" aria-label={tr('Input signal test')}>
      <h2>{tr('🎙️ Check the input signal')}</h2>
      <p>{tr('Start the test, then speak into the microphone or play the instrument. The routed input’s bar should move; if it stays at 0%, check the cable, the interface gain and the routing above. Nothing is recorded.')}</p>
      <div className="child-row">
        {running
          ? <button type="button" className="child-btn" onClick={stop}>{tr('⏹ Stop input test')}</button>
          : <button type="button" className="child-btn child-btn-primary" onClick={() => void start()}>{tr('▶ Start input test')}</button>}
      </div>
      {bar(tr('Input 1'), levels[0], routing !== 'in2')}
      {bar(tr('Input 2'), levels[1], routing !== 'in1')}
      {streamInfo && running && <p role="status">{streamInfo}</p>}
      {error && <p className="child-message child-message-error" role="alert">{error}</p>}
    </section>
  )
}

export function ParentAudioSetup(): React.ReactElement {
  const [s, setS] = useState(audioSettings())
  const [devices, setDevices] = useState<Devices | null>(null)
  const [permission, setPermission] = useState<MicPermission>('unknown')
  const [routing, setRouting] = useState<InputRouting>(() => {
    try { return parseInputRouting(localStorage.getItem(ROUTING_KEY)) } catch { return 'in1' }
  })
  const [toneOn, setToneOn] = useState(false)
  const project = useProjectStore((st) => st.project)

  const refresh = useCallback(async (): Promise<void> => {
    setDevices(await listDevices())
    try {
      const status = await navigator.permissions.query({ name: 'microphone' as PermissionName })
      setPermission(status.state as MicPermission)
      status.onchange = () => setPermission(status.state as MicPermission)
    } catch { setPermission('unknown') }
  }, [])

  useEffect(() => {
    void refresh()
    const onChange = (): void => { void refresh() }
    navigator.mediaDevices?.addEventListener?.('devicechange', onChange)
    const off = onAudioSettings((n) => setS({ ...n }))
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', onChange)
      off()
      try { testTone(liveContext(), false, 0, 0) } catch { /* no context */ }
    }
  }, [refresh])

  const applyRouting = (next: InputRouting): void => {
    setRouting(next)
    try { localStorage.setItem(ROUTING_KEY, next) } catch { /* not saved */ }
    // apply to the current song's audio/vocal tracks right away (engine
    // reads track.input when recording); new voice tracks keep the
    // Advanced Studio per-track choice, this is the parent default
    const st = useProjectStore.getState()
    for (const t of st.project.tracks) {
      if (t.type === 'audio' || t.type === 'vocal') st.updateTrack(t.id, { input: next })
    }
  }

  const noDevices = devices !== null && devices.inputs.length === 0 && devices.outputs.length === 0
  const inputMissing = !!s.inputId && s.inputId !== 'none' && devices !== null &&
    !devices.inputs.some((d) => d.deviceId === s.inputId)
  const outputMissing = !!s.outputId && devices !== null &&
    !devices.outputs.some((d) => d.deviceId === s.outputId)
  const host = hostDevice()
  const effectiveRate = s.driver === 'asio' ? (host?.sampleRate ?? s.hostRate) : s.sampleRate
  const effectiveBuffer = s.driver === 'asio' ? (host?.buffer ?? s.hostBuffer) : s.buffer
  const latency = bufferLatencyMs(effectiveBuffer, effectiveRate || 48000)
  const audioTracks = project.tracks.filter((t) => t.type === 'audio' || t.type === 'vocal').length

  return (
    <main className="child-home parent-setup">
      <h1>{tr('🎚️ Audio setup')}</h1>
      <p className="parent-lead">{tr('Choose the audio interface, where the microphone is plugged in, and how fast the app reacts. Settings are saved on this computer and applied immediately; a sample-rate or buffer change rebuilds live playback (a brief pause), no app restart is needed. Child Mode never sees these controls.')}</p>

      {noDevices && (
        <p className="child-message child-message-error" role="alert">
          {tr('⚠️ No audio input or output device was found on this computer. Connect the audio interface, then press “Refresh devices”. Until then the app can still make music with beats and the on-screen keyboard, but recording and hearing playback need a device.')}
        </p>
      )}
      {inputMissing && (
        <p className="child-message child-message-error" role="alert">
          {tr('⚠️ The chosen input device is not connected right now. Reconnect it or choose another input below — the choice is kept, not silently changed.')}
        </p>
      )}
      {outputMissing && s.driver !== 'asio' && (
        <p className="child-message child-message-error" role="alert">
          {tr('⚠️ The chosen output device is not connected; playback uses the system default device until it returns.')}
        </p>
      )}

      <section className="child-section" aria-label={tr('Audio devices')}>
        <h2>{tr('Audio device')}</h2>
        <div className="parent-form">
          <label className="parent-field">
            <span>{tr('Driver')}</span>
            <select className="child-input" value={s.driver}
              onChange={(e) => setAudioSettings({ driver: e.target.value as 'windows' | 'asio' })}>
              <option value="windows">{tr('System driver (standard)')}</option>
              <option value="asio">{tr('ASIO / other drivers (through the plugin host)')}</option>
            </select>
          </label>
          <label className="parent-field">
            <span>{tr('Input device (microphone / interface)')}</span>
            <select className="child-input" value={s.inputId}
              onChange={(e) => setAudioSettings({ inputId: e.target.value })}>
              <option value="">{tr('System default input')}</option>
              <option value="none">{tr('No input (recording off)')}</option>
              {(devices?.inputs ?? []).map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>{deviceName(d, i, 'Input')}</option>
              ))}
              {inputMissing && <option value={s.inputId}>{tr('Chosen device (not connected)')}</option>}
            </select>
          </label>
          {s.driver !== 'asio' && (
            <label className="parent-field">
              <span>{tr('Output device (speakers / headphones)')}</span>
              <select className="child-input" value={outputMissing ? '' : s.outputId}
                onChange={(e) => setAudioSettings({ outputId: e.target.value })}>
                <option value="">{tr('System default output')}</option>
                {(devices?.outputs ?? []).map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>{deviceName(d, i, 'Output')}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        {s.driver === 'asio' && (
          <div className="parent-host">
            <HostDeviceSection s={s} />
          </div>
        )}
        <div className="child-row">
          <button type="button" className="child-btn" onClick={() => void refresh()}>{tr('↻ Refresh devices')}</button>
          <button type="button" className="child-btn" aria-pressed={toneOn}
            onClick={() => {
              const ctx = liveContext()
              if (ctx.state === 'suspended') void ctx.resume()
              testTone(ctx, !toneOn, -36, 440)
              setToneOn(!toneOn)
            }}>
            {toneOn ? tr('⏹ Stop test tone') : tr('🔊 Play test tone (quiet)')}
          </button>
        </div>
        <p role="status">{micPermissionLabel(permission)}</p>
        <p>{trf('Found on this computer: {summary}. Device names can stay hidden until microphone permission is allowed.', {
          summary: devices === null ? tr('checking…') :
            `${trf(devices.inputs.length === 1 ? '{count} input device' : '{count} input devices', { count: devices.inputs.length })}, ` +
            trf(devices.outputs.length === 1 ? '{count} output device' : '{count} output devices', { count: devices.outputs.length })
        })}</p>
      </section>

      <section className="child-section" aria-label={tr('Input routing')}>
        <h2>{tr('Where is the microphone plugged in?')}</h2>
        <div className="parent-form">
          <label className="parent-field">
            <span>{tr('Recording input')}</span>
            <select className="child-input" value={routing}
              onChange={(e) => applyRouting(parseInputRouting(e.target.value))}>
              {INPUT_ROUTINGS.map((r) => <option key={r.id} value={r.id}>{tr(r.label)}</option>)}
            </select>
          </label>
        </div>
        <p>{tr(INPUT_ROUTINGS.find((r) => r.id === routing)?.hint ?? '')}</p>
        <p>{trf(audioTracks === 1
          ? 'Applied to the {count} voice/audio track in “{name}” and saved as the parent default on this computer. A single track can still be changed in Advanced Studio.'
          : 'Applied to the {count} voice/audio tracks in “{name}” and saved as the parent default on this computer. A single track can still be changed in Advanced Studio.',
          { count: audioTracks, name: project.name })}</p>
      </section>

      <InputMeter routing={routing} />

      {s.driver !== 'asio' && (
        <section className="child-section" aria-label={tr('Sample rate and buffer')}>
          <h2>{tr('Sample rate & buffer')}</h2>
          <div className="parent-form">
            <label className="parent-field">
              <span>{tr('Sample rate')}</span>
              <select className="child-input" value={s.sampleRate}
                onChange={(e) => setAudioSettings({ sampleRate: Number(e.target.value) })}>
                <option value={0}>{tr('Automatic (what the device uses)')}</option>
                {AUDIO_SAMPLE_RATES.map((r) => (
                  <option key={r} value={r}>{r.toLocaleString()} Hz</option>
                ))}
              </select>
            </label>
            <label className="parent-field">
              <span>{tr('Buffer size')}</span>
              <select className="child-input" value={s.buffer}
                onChange={(e) => setAudioSettings({ buffer: Number(e.target.value) })}>
                <option value={0}>{tr('Automatic (small)')}</option>
                {AUDIO_BUFFERS.map((b) => (
                  <option key={b} value={b}>
                    {trf('{n} samples', { n: b })}{bufferLatencyMs(b, effectiveRate || 48000)
                      ? trf(' ({ms} ms)', { ms: bufferLatencyMs(b, effectiveRate || 48000)!.toFixed(1) }) : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="parent-field">
              <span>{tr('Driver error compensation (ms)')}</span>
              <input className="child-input" type="number" step={0.5} min={-1000} max={1000}
                value={s.compensationMs}
                onChange={(e) => setAudioSettings({ compensationMs: Number(e.target.value) || 0 })} />
            </label>
          </div>
          <p>
            {tr('A smaller buffer reacts faster when playing or recording; a larger one is safer against crackling.')}
            {latency !== null
              ? trf(' One buffer is currently about {ms} ms.', { ms: latency.toFixed(1) })
              : tr(' With automatic settings the device chooses; the exact latency is shown in Settings → Audio.')}
            {tr(' If recordings land too late or too early, correct it with the compensation (positive = earlier). 48,000 Hz with a 128–256 sample buffer is a good start for most interfaces.')}
          </p>
        </section>
      )}
      {s.driver === 'asio' && (
        <section className="child-section" aria-label={tr('Sample rate and buffer')}>
          <h2>{tr('Sample rate & buffer')}</h2>
          <p>
            {tr('With the ASIO/host driver, sample rate and buffer are set on the device itself — use the device controls above')}
            {host?.ok
              ? trf(' (currently {rate} Hz, buffer {buffer} samples{latency})', {
                  rate: host.sampleRate?.toLocaleString() ?? '',
                  buffer: host.buffer ?? '',
                  latency: latency !== null ? trf(', about {ms} ms', { ms: latency.toFixed(1) }) : ''
                })
              : tr(' (the device is not open yet, so its rate and buffer are not known)')}
            {tr('.')}
          </p>
        </section>
      )}
    </main>
  )
}

// ── Plugins & samples ────────────────────────────────────────────────────────

export function ParentPluginsSamples(): React.ReactElement {
  return (
    <main className="child-home parent-setup">
      <h1>{tr('🧩 Plugins & samples')}</h1>
      <p className="parent-lead">{tr('Plugin folders, the plugin search and sample folders live here, behind the PIN. In Child Mode’s Sound Lab your child can only listen to samples and add them to the song — no folder or filesystem controls.')}</p>
      <section className="child-section" aria-label={tr('Plugins')}>
        <h2>{tr('Plugins')}</h2>
        <PluginsTab />
      </section>
      <section className="child-section" aria-label={tr('Sample folders')}>
        <h2>{tr('Sample folders')}</h2>
        <SamplesTab manageFolders />
      </section>
    </main>
  )
}

// ── Diagnostics ──────────────────────────────────────────────────────────────

export function ParentDiagnostics(): React.ReactElement {
  const [report, setReport] = useState<string>(() => tr('Collecting…'))
  const [logs, setLogs] = useState<string>('')
  const [message, setMessage] = useState<string | null>(null)
  const [logOn, setLogOn] = useState<boolean>(diagIsOn())
  const project = useProjectStore((st) => st.project)
  const filePath = useProjectStore((st) => st.filePath)
  const midiPorts = useMidiHw((st) => st.ports)
  const midiAvailable = useMidiHw((st) => st.available)

  const collect = useCallback(async (): Promise<void> => {
    const s = audioSettings()
    const devices = await listDevices().catch(() => ({ inputs: [], outputs: [] }))
    const host = hostDevice()
    let backend = tr('offline (AI/library backend not reachable; core recording still works)')
    try {
      const h = await api.health()
      backend = trf('online, status {status}', { status: h.status }) +
        (h.version ? trf(', version {version}', { version: h.version }) : '') +
        (h.hardware ? trf(', {gpu} / {backend}, {cores} cores', { gpu: h.hardware.gpu || 'CPU', backend: h.hardware.backend, cores: h.hardware.cores }) : '')
    } catch { /* stays offline */ }
    let sampleFolders: string[] = []
    try { sampleFolders = (await api.samples.folders()).folders } catch { /* backend offline */ }
    const plugins = usePluginsStore.getState()
    const text = buildDiagnosticsReport({
      appVersion: __APP_VERSION__,
      generatedAt: new Date().toISOString(),
      platform: navigator.platform || 'unknown',
      userAgent: navigator.userAgent,
      backend,
      audio: [
        s.driver === 'asio' ? trf('Driver: ASIO/host ({type})', { type: s.hostType }) : tr('Driver: system driver'),
        trf('Input: {input}; output: {output}', {
          input: s.inputId === 'none' ? tr('none chosen') : s.inputId ? tr('chosen device') : tr('system default'),
          output: s.driver === 'asio' ? (host?.device ?? tr('host device not open')) : s.outputId ? tr('chosen device') : tr('system default')
        }),
        trf('Devices found: {inputs} input(s), {outputs} output(s)', { inputs: devices.inputs.length, outputs: devices.outputs.length }),
        ...devices.inputs.map((d, i) => trf('  input {n}: {name}', { n: i + 1, name: d.label || tr('(name hidden until permission)') })),
        ...devices.outputs.map((d, i) => trf('  output {n}: {name}', { n: i + 1, name: d.label || tr('(name hidden until permission)') })),
        trf('Sample rate: {rate}; buffer: {buffer}; compensation: {ms} ms', {
          rate: s.driver === 'asio' ? (host?.sampleRate ?? s.hostRate) || tr('device default') : s.sampleRate || tr('automatic'),
          buffer: s.driver === 'asio' ? (host?.buffer ?? s.hostBuffer) || tr('driver default') : s.buffer || tr('automatic'),
          ms: s.compensationMs
        })
      ],
      midiDevices: midiAvailable
        ? midiPorts.map((p) => `${p.name} (${p.type}, ${p.state})`)
        : [tr('Web MIDI unavailable in this environment')],
      projectName: project.name,
      projectPath: filePath,
      recentProjects: recentProjects(),
      plugins: plugins.available === false
        ? tr('plugin host not part of this installation (development build)')
        : trf('{count} plugin(s) found', { count: plugins.plugins.length }) +
          (plugins.scannedAt ? trf(', last search {date}', { date: new Date(plugins.scannedAt).toLocaleString() }) : tr(', never searched')) +
          (plugins.failed.length ? trf(', {count} file(s) unusable', { count: plugins.failed.length }) : ''),
      sampleFolders,
      detailedLogOn: diagIsOn()
    })
    setReport(text)
    setLogOn(diagIsOn())
    try {
      flushDiag()
      const collected = await window.api.diag.collect(text)
      // only the tail is shown, and always redacted (spec §12)
      setLogs(redactSecrets(collected).slice(-12000))
    } catch {
      setLogs(tr('(logs could not be read in this environment)'))
    }
  }, [project.name, filePath, midiPorts, midiAvailable])

  useEffect(() => { void collect() }, [collect])
  useEffect(() => onHostDevice(() => { void collect() }), [collect])

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(redactSecrets(`${report}\n\n${logs}`))
      setMessage(tr('Diagnostics copied (secrets redacted). Nothing was sent anywhere.'))
    } catch { setMessage(tr('Copying did not work here — select the text and copy it manually.')) }
  }

  const save = async (): Promise<void> => {
    try {
      const path = await window.api.diag.save(redactSecrets(`${report}\n\n${logs}`))
      setMessage(path ? trf('Saved to {path} (secrets redacted).', { path }) : tr('Not saved.'))
    } catch { setMessage(tr('Saving did not work in this environment.')) }
  }

  return (
    <main className="child-home parent-setup">
      <h1>{tr('🩺 Diagnostics')}</h1>
      <p className="parent-lead">{tr('For troubleshooting with a grown-up’s eyes only: versions, backend, audio/MIDI devices, project paths and the last logs. API keys, tokens and passwords are redacted before anything is shown, copied or saved. Nothing is sent anywhere automatically.')}</p>
      <div className="child-row">
        <button type="button" className="child-btn" onClick={() => void collect()}>{tr('↻ Refresh')}</button>
        <button type="button" className="child-btn" onClick={() => void copy()}>{tr('📋 Copy diagnostics')}</button>
        <button type="button" className="child-btn" onClick={() => void save()}>{tr('💾 Save diagnostics…')}</button>
        <button type="button" className="child-btn" aria-pressed={logOn}
          onClick={() => void setDiag(!logOn).then((on) => { setLogOn(on); void collect() })}>
          {logOn ? tr('Detailed log: ON') : tr('Detailed log: OFF')}
        </button>
        <button type="button" className="child-btn"
          onClick={() => {
            if (window.confirm(tr('Clear the detailed log on this computer?'))) {
              void window.api.diag.clear().then(() => { setMessage(tr('Detailed log cleared.')); void collect() })
            }
          }}>
          {tr('Clear detailed log')}
        </button>
      </div>
      {message && <p className="child-message" role="status">{message}</p>}
      <section className="child-section" aria-label={tr('Diagnostics summary')}>
        <h2>{tr('Summary')}</h2>
        <pre className="parent-diag">{report}</pre>
      </section>
      <section className="child-section" aria-label={tr('Recent logs')}>
        <h2>{tr('Recent logs (redacted)')}</h2>
        <pre className="parent-diag">{logs || tr('Collecting…')}</pre>
      </section>
    </main>
  )
}
