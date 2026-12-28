// Connect Phone (Milestone 4, spec §6.3): Parent Mode screen for the mobile
// companion. The service itself lives in the main process (companion.ts);
// this screen only drives its narrow, parent-gated IPC. The QR code carries
// a short-lived pairing secret plus the TLS fingerprint to pin — never a
// permanent secret.
import React, { useEffect, useMemo, useState } from 'react'
import { encodeQr } from './qr'
import { api as backendApi, type SampleEntry } from '../../lib/api'
import { PhoneMicPanel } from './PhoneMicPanel'
import { tr, trf } from '../../i18n/tr'

const ROLE_LABELS: Array<{ id: string; label: string; hint: string }> = [
  { id: 'remote-control', label: 'Remote Control', hint: 'Play, pause, stop, record and count-in from the phone.' },
  { id: 'sample-player', label: 'Sound Pads', hint: 'Tap pads on the phone; the studio plays the sounds and can record them into the song.' },
  {
    id: 'microphone',
    label: 'Microphone',
    hint: 'Stream the phone microphone to the studio as an extra named input track (mono 48 kHz).'
  }
]

function QrSvg({ text }: { text: string }): React.ReactElement {
  const qr = useMemo(() => {
    try {
      return encodeQr(text)
    } catch {
      return null
    }
  }, [text])
  if (!qr) return <p className="child-message child-message-error">{tr('The pairing QR code could not be drawn. Use the code instead.')}</p>
  const quiet = 4
  const size = qr.size + quiet * 2
  const path = qr.modules
    .map((row, y) => row.map((dark, x) => (dark ? `M${x + quiet} ${y + quiet}h1v1h-1z` : '')).join(''))
    .join('')
  return (
    <svg
      role="img"
      aria-label={tr('Pairing QR code for the ScarLiX Companion app')}
      viewBox={`0 0 ${size} ${size}`}
      width={264}
      height={264}
      style={{ background: '#fff', borderRadius: 16, padding: 0 }}
    >
      <path d={path} fill="#111" />
    </svg>
  )
}

function PendingRequest({ request, onDone }: {
  request: CompanionAdminState['pending'][number]
  onDone: (state?: CompanionAdminState) => void
}): React.ReactElement {
  const [roles, setRoles] = useState<string[]>(['remote-control', 'sample-player', 'microphone'])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const api = window.api.companion
  const toggle = (id: string): void =>
    setRoles((current) => (current.includes(id) ? current.filter((r) => r !== id) : [...current, id]))
  const act = async (approve: boolean): Promise<void> => {
    if (!api || busy) return
    setBusy(true)
    setError(null)
    try {
      const result = approve ? await api.approve(request.id, roles) : await api.deny(request.id)
      if (!result.ok) setError(result.error ? tr(result.error) : tr('That did not work. Try again.'))
      onDone(result.state)
    } catch {
      setError(tr('That did not work. Try again.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="child-section" aria-label={trf('Pairing request from {name}', { name: request.deviceName })}>
      <h2>{trf('📱 {name} wants to connect', { name: request.deviceName })}</h2>
      <p>{tr('Choose what this phone may do, then approve. Nothing works until you approve here.')}</p>
      {ROLE_LABELS.map((role) => (
        <label key={role.id} className="child-row" style={{ cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={roles.includes(role.id)}
            onChange={() => toggle(role.id)}
            style={{ width: 24, height: 24 }}
          />
          <span>
            <strong>{tr(role.label)}</strong> — {tr(role.hint)}
          </span>
        </label>
      ))}
      {error && <p className="child-message child-message-error" role="alert">{error}</p>}
      <div className="child-row">
        <button
          type="button"
          className="child-btn child-btn-primary"
          disabled={busy || roles.length === 0}
          onClick={() => void act(true)}
        >
          {tr('Approve this phone')}
        </button>
        <button type="button" className="child-btn" disabled={busy} onClick={() => void act(false)}>
          {tr('Deny')}
        </button>
      </div>
    </section>
  )
}

// Pad banks (Milestone 5, spec §6.6): the desktop owns the banks. Built-in
// drum kits are fixed; a parent builds custom banks from the sample
// library. The phone only receives labels/colours/status — never paths.
function PadBanks({ state, busy, run }: {
  state: CompanionAdminState
  busy: boolean
  run: (action: () => Promise<{ ok: boolean; error?: string; state?: CompanionAdminState }>) => Promise<void>
}): React.ReactElement {
  const api = window.api.companion!
  const [newBankName, setNewBankName] = useState('')
  const [targetBankId, setTargetBankId] = useState('')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SampleEntry[]>([])
  const [searchError, setSearchError] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const customBanks = state.banks.filter((b) => b.kind === 'custom')
  const targetBank = customBanks.find((b) => b.id === targetBankId) ?? customBanks[0]

  const search = async (): Promise<void> => {
    setSearching(true)
    setSearchError(null)
    try {
      const r = await backendApi.samples.search(query)
      setResults(r.items.slice(0, 12))
      if (r.items.length === 0) {
        setSearchError(tr('No samples found. Add a sample folder in Parent Mode → Plugins & samples first.'))
      }
    } catch {
      setResults([])
      setSearchError(tr('The sample library could not be searched — is the local backend running?'))
    } finally {
      setSearching(false)
    }
  }

  return (
    <section className="child-section" aria-label={tr('Sound pad banks')}>
      <h2>{tr('🥁 Sound pad banks')}</h2>
      <p>{tr('The studio owns the pad banks; the phone sends tap events and the studio plays the sounds here. Built-in drum kits are ready to use. Build your own bank from the sample library and the phone can choose it in the Sound Pads screen.')}</p>
      <label className="child-row" style={{ cursor: 'pointer', flexWrap: 'nowrap', alignItems: 'flex-start' }}>
        <input
          type="checkbox"
          checked={state.padRecording}
          disabled={busy}
          onChange={(e) => void run(() => api.setPadRecording(e.target.checked, state.padQuantize))}
          style={{ width: 24, height: 24 }}
        />
        <span>
          <strong>{tr('● Record phone pads into the song')}</strong>
          {tr(' — every tap is captured as notes/clips on a Phone Beat / Phone Samples track. The phone and Child Mode show when this is on.')}
        </span>
      </label>
      <label className="child-row" style={{ cursor: 'pointer', flexWrap: 'nowrap', alignItems: 'flex-start' }}>
        <input
          type="checkbox"
          checked={state.padQuantize}
          disabled={busy || !state.padRecording}
          onChange={(e) => void run(() => api.setPadRecording(state.padRecording, e.target.checked))}
          style={{ width: 24, height: 24 }}
        />
        <span>
          <strong>{tr('Quantize captured taps')}</strong>
          {tr(' — snap them to the nearest sixteenth note. Turn off to keep the exact timing.')}
        </span>
      </label>

      {state.banks.map((bank) => (
        <div key={bank.id} style={{ marginTop: 16 }}>
          <div className="child-row" style={{ justifyContent: 'space-between' }}>
            <strong>
              {bank.kind === 'builtin' ? trf('{label} (built-in)', { label: bank.label }) : bank.label}
            </strong>
            {bank.kind === 'custom' && (
              <button
                type="button"
                className="child-btn"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(trf('Delete the bank “{label}”? Songs that used it keep their recorded notes/clips.', { label: bank.label }))) {
                    void run(() => api.deleteBank(bank.id))
                  }
                }}
              >
                {tr('Delete bank')}
              </button>
            )}
          </div>
          {bank.pads.length === 0 ? (
            <p>{tr('No pads yet — add samples below.')}</p>
          ) : (
            <div className="child-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              {bank.pads.map((pad) => (
                <span
                  key={pad.id}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 12px',
                    borderRadius: 12, border: `2px solid ${pad.color}`,
                    opacity: pad.status === 'missing' ? 0.55 : 1
                  }}
                  title={pad.status === 'missing'
                    ? trf('Missing on this computer: {name}', { name: pad.sampleName ?? pad.label })
                    : pad.sampleName ?? pad.label}
                >
                  <span aria-hidden="true" style={{
                    width: 14, height: 14, borderRadius: 7, background: pad.color, display: 'inline-block'
                  }} />
                  {pad.label}{pad.status === 'missing' ? tr(' (missing file)') : ''}
                  {bank.kind === 'custom' && (
                    <button
                      type="button"
                      className="child-btn"
                      style={{ minHeight: 32, padding: '2px 10px' }}
                      disabled={busy}
                      aria-label={trf('Remove pad {label}', { label: pad.label })}
                      onClick={() => void run(() => api.removePad(bank.id, pad.id))}
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
      ))}

      <div className="child-row" style={{ marginTop: 20, flexWrap: 'wrap' }}>
        <label className="child-label" htmlFor="new-bank-name">{tr('New bank name')}</label>
        <input
          id="new-bank-name"
          className="child-input"
          value={newBankName}
          maxLength={40}
          placeholder={tr('e.g. Family FX')}
          onChange={(e) => setNewBankName(e.target.value)}
        />
        <button
          type="button"
          className="child-btn child-btn-primary"
          disabled={busy || newBankName.trim().length === 0}
          onClick={() => void run(async () => {
            const result = await api.createBank(newBankName.trim())
            if (result.ok) setNewBankName('')
            return result
          })}
        >
          {tr('Create bank')}
        </button>
      </div>

      {customBanks.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div className="child-row" style={{ flexWrap: 'wrap' }}>
            <label className="child-label" htmlFor="pad-target-bank">{tr('Add samples to')}</label>
            <select
              id="pad-target-bank"
              className="child-input"
              value={targetBank?.id ?? ''}
              onChange={(e) => setTargetBankId(e.target.value)}
            >
              {customBanks.map((bank) => (
                <option key={bank.id} value={bank.id}>{bank.label}</option>
              ))}
            </select>
            <label className="child-label" htmlFor="pad-sample-search">{tr('Search samples')}</label>
            <input
              id="pad-sample-search"
              className="child-input"
              value={query}
              placeholder={tr('e.g. clap, shaker, boom')}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void search() }}
            />
            <button type="button" className="child-btn" disabled={busy || searching} onClick={() => void search()}>
              {searching ? tr('Searching…') : tr('Search')}
            </button>
          </div>
          {searchError && <p className="child-message child-message-error" role="alert">{searchError}</p>}
          {results.map((entry) => (
            <div key={entry.path} className="child-row" style={{ justifyContent: 'space-between' }}>
              <span>{entry.name}</span>
              <button
                type="button"
                className="child-btn"
                disabled={busy || !targetBank}
                onClick={() => targetBank && void run(() =>
                  api.addSamplePad(targetBank.id, entry.path, entry.name.replace(/\.[^.]+$/, '')))}
              >
                {tr('Add as pad')}
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export function ParentConnectPhone(): React.ReactElement {
  const api = window.api.companion
  const [state, setState] = useState<CompanionAdminState | null>(null)
  const [host, setHost] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    if (!api) return
    let alive = true
    const poll = async (): Promise<void> => {
      try {
        const result = await api.adminState()
        if (!alive) return
        if (result.ok) {
          setState(result.state)
          setHost((current) => current || result.state.host || result.state.lanAddresses[0] || '')
        } else {
          setError(result.error)
        }
      } catch { /* keep last state */ }
      if (alive) setNow(Date.now())
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 1000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [api])

  if (!api) {
    return (
      <main className="child-home">
        <h1>{tr('Connect Phone')}</h1>
        <p>{tr('Phone pairing is only available in the desktop app.')}</p>
      </main>
    )
  }

  const apply = (result: { ok: boolean; error?: string; state?: CompanionAdminState }): void => {
    if (result.state) setState(result.state)
    setError(result.ok ? null : result.error ? tr(result.error) : tr('That did not work. Try again.'))
  }
  const run = async (action: () => Promise<{ ok: boolean; error?: string; state?: CompanionAdminState }>): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      apply(await action())
    } catch {
      setError(tr('That did not work. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  const pairing = state?.pairing ?? null
  const secondsLeft = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / 1000)) : 0
  const connected = state?.devices.filter((d) => d.connected) ?? []

  return (
    <main className="child-home">
      <h1>{tr('Connect Phone')}</h1>
      <p>{tr('A paired Android phone on your home Wi-Fi can remote-control playback and recording, tap drum pads and stream its microphone as an extra input. The studio stays in charge: the phone cannot delete songs, change settings or open files. Pairing always needs your approval here, and you can revoke a phone at any time.')}</p>
      {error && <p className="child-message child-message-error" role="alert">{error}</p>}
      {state === null ? (
        <p role="status">{tr('Checking…')}</p>
      ) : (
        <>
          <section className="child-section" aria-label={tr('Phone connection')}>
            <h2>{state.enabled ? tr('🟢 Phone connection is on') : tr('⚪ Phone connection is off')}</h2>
            {state.enabled ? (
              <p>
                {trf('Listening on {host}:{port} ({name}).', { host: state.host ?? '', port: state.port, name: state.desktopName })}
                {connected.length > 0
                  ? trf(' Connected now: {names}.', { names: connected.map((d) => d.name).join(', ') })
                  : tr(' No phone is connected right now.')}
              </p>
            ) : (
              <p>{tr('It stays off until you turn it on, and it never starts by itself when the studio opens. It listens only on your home network address below — not on the internet.')}</p>
            )}
            {state.lanAddresses.length === 0 && (
              <p className="child-message child-message-error" role="alert">{tr('No home-network address was found on this computer, so a phone cannot reach the studio. Connect this computer to your home Wi-Fi or cable network first.')}</p>
            )}
            <div className="child-row">
              {state.lanAddresses.length > 1 && !state.enabled && (
                <>
                  <label className="child-label" htmlFor="companion-host">{tr('Network address')}</label>
                  <select
                    id="companion-host"
                    className="child-input"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                  >
                    {state.lanAddresses.map((address) => (
                      <option key={address} value={address}>{address}</option>
                    ))}
                  </select>
                </>
              )}
              {state.enabled ? (
                <button
                  type="button"
                  className="child-btn"
                  disabled={busy}
                  onClick={() => void run(() => api.setEnabled(false))}
                >
                  {tr('Turn off phone connection')}
                </button>
              ) : (
                <button
                  type="button"
                  className="child-btn child-btn-primary"
                  disabled={busy || state.lanAddresses.length === 0}
                  onClick={() => void run(() => api.setEnabled(true, host || undefined))}
                >
                  {tr('Turn on phone connection')}
                </button>
              )}
            </div>
            {state.error && <p className="child-message child-message-error" role="alert">{tr(state.error)}</p>}
          </section>

          {state.enabled && (
            <section className="child-section" aria-label={tr('Pair a phone')}>
              <h2>{tr('Pair a phone')}</h2>
              {pairing && secondsLeft > 0 ? (
                <div className="child-row" style={{ alignItems: 'flex-start', gap: 24 }}>
                  <QrSvg text={pairing.qrPayload} />
                  <div>
                    <p>{trf('In the ScarLiX Companion app, scan this code — or type the studio address {host}:{port} and this pairing code:', { host: state.host ?? '', port: state.port })}</p>
                    <p style={{ fontSize: 44, fontWeight: 800, letterSpacing: 6 }} aria-label={trf('Pairing code {code}', { code: pairing.code })}>
                      {pairing.code}
                    </p>
                    <p>{trf('The code works once and expires in {time}. The phone still needs your approval below before it can do anything.', {
                      time: `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`
                    })}</p>
                    <button
                      type="button"
                      className="child-btn"
                      disabled={busy}
                      onClick={() => void run(() => api.newPairingCode())}
                    >
                      {tr('New code')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p>{tr('No pairing code is open. Open one when the phone is in your hand.')}</p>
                  <button
                    type="button"
                    className="child-btn child-btn-primary"
                    disabled={busy}
                    onClick={() => void run(() => api.newPairingCode())}
                  >
                    {tr('Show pairing code')}
                  </button>
                </>
              )}
            </section>
          )}

          {state.pending.map((request) => (
            <PendingRequest
              key={request.id}
              request={request}
              onDone={(next) => { if (next) setState(next) }}
            />
          ))}

          <section className="child-section" aria-label={tr('Paired phones')}>
            <h2>{tr('Paired phones')}</h2>
            {state.devices.length === 0 ? (
              <p>{tr('No phone is paired yet.')}</p>
            ) : (
              state.devices.map((device) => (
                <div key={device.id} className="child-row" style={{ justifyContent: 'space-between' }}>
                  <span>
                    <strong>{device.connected ? '🟢' : '⚪'} {device.name}</strong>{' '}
                    — {device.roles.map((r) => { const l = ROLE_LABELS.find((x) => x.id === r)?.label; return l ? tr(l) : r }).join(', ')}
                    {device.connected ? tr(' · connected now') : ''}
                    {device.roles.includes('sample-player') ? trf(' · pads: {bank}', { bank: device.selectedBankLabel }) : ''}
                  </span>
                  <button
                    type="button"
                    className="child-btn"
                    disabled={busy}
                    onClick={() => void run(() => api.revoke(device.id))}
                  >
                    {tr('Revoke')}
                  </button>
                </div>
              ))
            )}
            <p>{tr('Revoking works immediately, even while the phone is connected. A revoked phone must pair again with a new code and your approval.')}</p>
          </section>

          <PhoneMicPanel parent />

          <PadBanks state={state} busy={busy} run={run} />

          <section className="child-section" aria-label={tr('Connection security')}>
            <h2>{tr('How the connection is protected')}</h2>
            <p>{trf("The phone talks to the studio over encrypted HTTPS on your home network and checks this studio's fingerprint ({fingerprint}…) from the QR code. Each paired phone has its own secret token; the studio stores only a hash of it. Phone-microphone audio travels the same encrypted connection as framed mono 48 kHz PCM; only a phone with the Microphone role may stream, and revoking stops it at once.", { fingerprint: state.fingerprint.slice(0, 16) })}</p>
          </section>
        </>
      )}
    </main>
  )
}
