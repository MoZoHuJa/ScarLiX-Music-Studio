// ScarLiX Parent Mode (Milestone 1, spec §2.2).
// Entry is gated by a parent-chosen PIN verified in the main process
// (scrypt hash in userData, see src/main/parent-pin.ts) — no hard-coded PIN.
// Inside: the full upstream Advanced Studio, the existing Settings/setup
// screens, PIN change and licence attribution. Returning to Child Mode
// locks Parent Mode again, without restarting the app.
import React, { useEffect, useState } from 'react'
import { useUIStore } from '../../stores/ui.store'
import { ParentAudioSetup, ParentDiagnostics, ParentPluginsSamples } from './ParentSetup'
import { ParentConnectPhone } from './ConnectPhone'
import { LanguageSwitch } from '../child/LanguageSwitch'
import { tr, trf } from '../../i18n/tr'

const pinHint = (): string => tr('Choose a PIN of 4 to 8 digits. You will need it every time you open Parent Mode.')

function PinField({ id, label, value, onChange, autoFocus }: {
  id: string; label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean
}): React.ReactElement {
  return (
    <div className="child-row">
      <label className="child-label" htmlFor={id}>{label}</label>
      <input id={id} className="child-input child-pin" type="password" inputMode="numeric"
        autoComplete="off" autoFocus={autoFocus} value={value} maxLength={8}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ''))} />
    </div>
  )
}

export function ParentGate(): React.ReactElement {
  const unlockParentMode = useUIStore((s) => s.unlockParentMode)
  const backToChildMode = useUIStore((s) => s.backToChildMode)
  useUIStore((s) => s.language) // re-render in the chosen language
  const [pinSet, setPinSet] = useState<boolean | null>(null)
  const [pin, setPin] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const api = window.api.parent

  useEffect(() => {
    if (!api) { setPinSet(false); return }
    api.status().then((s) => setPinSet(s.pinSet)).catch(() => setPinSet(false))
  }, [api])

  const submit = async (): Promise<void> => {
    if (!api || busy) return
    setError(null)
    if (pinSet === false && pin !== confirm) { setError(tr('The two PINs are not the same. Try again.')); return }
    setBusy(true)
    try {
      const result = pinSet ? await api.verify(pin) : await api.setPin(pin)
      if (result.ok) unlockParentMode()
      else setError(result.error ? tr(result.error) : result.error)
    } catch {
      setError(tr('Parent Mode could not be opened. Try again.'))
    } finally {
      setBusy(false)
      setPin(''); setConfirm('')
    }
  }

  return (
    <div className="child-shell">
      <main className="child-home parent-gate">
        <h1>{tr('🔒 Parent Mode')}</h1>
        <LanguageSwitch />
        {!api ? (
          <>
            <p>{tr('Parent Mode is only available in the desktop app.')}</p>
            <button type="button" className="child-btn child-btn-primary" onClick={backToChildMode}>
              {tr('Back to Child Mode')}
            </button>
          </>
        ) : pinSet === null ? (
          <p role="status">{tr('Checking…')}</p>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void submit() }}>
            <p>{pinSet ? tr('Enter your parent PIN.') : trf('First time here? {hint}', { hint: pinHint() })}</p>
            <PinField id="parent-pin" label={tr('Parent PIN')} value={pin} onChange={setPin} autoFocus />
            {!pinSet && (
              <PinField id="parent-pin-confirm" label={tr('Type it again')} value={confirm} onChange={setConfirm} />
            )}
            {error && <p className="child-message child-message-error" role="alert">{error}</p>}
            <div className="child-row">
              <button type="submit" className="child-btn child-btn-primary" disabled={busy || pin.length < 4}>
                {pinSet ? tr('Open Parent Mode') : tr('Set PIN and open Parent Mode')}
              </button>
              <button type="button" className="child-btn" onClick={backToChildMode}>
                {tr('Back to Child Mode')}
              </button>
            </div>
          </form>
        )}
      </main>
    </div>
  )
}

function ChangePin(): React.ReactElement {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const api = window.api.parent
  if (!api) return <p>{tr('Changing the PIN is only available in the desktop app.')}</p>
  const submit = async (): Promise<void> => {
    const result = await api.changePin(current, next).catch(() => null)
    setMessage(result?.ok ? tr('PIN changed.') : result?.error ? tr(result.error) : tr('The PIN could not be changed.'))
    setCurrent(''); setNext('')
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <PinField id="parent-pin-current" label={tr('Current PIN')} value={current} onChange={setCurrent} />
      <PinField id="parent-pin-next" label={tr('New PIN')} value={next} onChange={setNext} />
      {message && <p className="child-message" role="status">{message}</p>}
      <button type="submit" className="child-btn" disabled={current.length < 4 || next.length < 4}>
        {tr('Change PIN')}
      </button>
    </form>
  )
}

export function ParentShell({ advanced, settings }: {
  advanced: React.ReactNode
  settings: React.ReactNode
}): React.ReactElement {
  const parentView = useUIStore((s) => s.parentView)
  const setParentView = useUIStore((s) => s.setParentView)
  const backToChildMode = useUIStore((s) => s.backToChildMode)
  useUIStore((s) => s.language) // re-render in the chosen language

  return (
    <div className="child-shell">
      <header className="child-header">
        <span className="child-brand"><span aria-hidden="true">🎶</span> {tr('ScarLiX Music Studio — Parent Mode')}</span>
        <nav className="child-transport" aria-label={tr('Parent Mode')}>
          <button type="button" className="child-btn" aria-pressed={parentView === 'home'}
            onClick={() => setParentView('home')}>{tr('Parent home')}</button>
          <button type="button" className="child-btn" aria-pressed={parentView === 'audio'}
            onClick={() => setParentView('audio')}>{tr('Audio setup')}</button>
          <button type="button" className="child-btn" aria-pressed={parentView === 'plugins-samples'}
            onClick={() => setParentView('plugins-samples')}>{tr('Plugins & samples')}</button>
          <button type="button" className="child-btn" aria-pressed={parentView === 'diagnostics'}
            onClick={() => setParentView('diagnostics')}>{tr('Diagnostics')}</button>
          <button type="button" className="child-btn" aria-pressed={parentView === 'connect-phone'}
            onClick={() => setParentView('connect-phone')}>{tr('Connect Phone')}</button>
          <button type="button" className="child-btn" aria-pressed={parentView === 'advanced'}
            onClick={() => setParentView('advanced')}>{tr('Advanced Studio')}</button>
          <button type="button" className="child-btn" aria-pressed={parentView === 'settings'}
            onClick={() => setParentView('settings')}>{tr('Settings & setup')}</button>
          <button type="button" className="child-btn child-btn-primary" onClick={backToChildMode}>
            {tr('Back to Child Mode')}
          </button>
          <LanguageSwitch />
        </nav>
      </header>
      {parentView === 'audio' ? (
        <ParentAudioSetup />
      ) : parentView === 'plugins-samples' ? (
        <ParentPluginsSamples />
      ) : parentView === 'diagnostics' ? (
        <ParentDiagnostics />
      ) : parentView === 'connect-phone' ? (
        <ParentConnectPhone />
      ) : parentView === 'advanced' ? (
        <div className="parent-embed">{advanced}</div>
      ) : parentView === 'settings' ? (
        <div className="parent-embed parent-settings">{settings}</div>
      ) : (
        <main className="child-home">
          <h1>{tr('Parent Mode')}</h1>
          <div className="child-grid">
            <button type="button" className="child-card" onClick={() => setParentView('audio')}>
              <span className="child-card-icon" aria-hidden="true">🎚️</span>
              <span className="child-card-label">{tr('Audio setup')}</span>
              <span className="child-card-tagline">{tr('Audio interface, microphone input, sample rate, buffer and an input signal test')}</span>
            </button>
            <button type="button" className="child-card" onClick={() => setParentView('plugins-samples')}>
              <span className="child-card-icon" aria-hidden="true">🧩</span>
              <span className="child-card-label">{tr('Plugins & samples')}</span>
              <span className="child-card-tagline">{tr('Plugin folders and search, sample folders for Sound Lab')}</span>
            </button>
            <button type="button" className="child-card" onClick={() => setParentView('diagnostics')}>
              <span className="child-card-icon" aria-hidden="true">🩺</span>
              <span className="child-card-label">{tr('Diagnostics')}</span>
              <span className="child-card-tagline">{tr('Versions, backend, devices and logs — with secrets redacted')}</span>
            </button>
            <button type="button" className="child-card" onClick={() => setParentView('connect-phone')}>
              <span className="child-card-icon" aria-hidden="true">📱</span>
              <span className="child-card-label">{tr('Connect Phone')}</span>
              <span className="child-card-tagline">{tr('Pair an Android phone as a remote control and drum pads on your home Wi-Fi')}</span>
            </button>
            <button type="button" className="child-card" onClick={() => setParentView('advanced')}>
              <span className="child-card-icon" aria-hidden="true">🎛️</span>
              <span className="child-card-label">{tr('Advanced Studio')}</span>
              <span className="child-card-tagline">{tr('The full studio: timeline, mixer, instruments, mastering and AI tools')}</span>
            </button>
            <button type="button" className="child-card" onClick={() => setParentView('settings')}>
              <span className="child-card-icon" aria-hidden="true">⚙️</span>
              <span className="child-card-label">{tr('Settings & setup')}</span>
              <span className="child-card-tagline">{tr('Audio devices, MIDI, plugins, AI engines and models, updates')}</span>
            </button>
          </div>
          <section className="child-section" aria-label={tr('First start — parent checklist')}>
            <h2>{tr('First start — parent checklist')}</h2>
            <p>{tr('1. Audio setup: choose the interface and microphone input and test the input signal.')}</p>
            <p>{tr('2. Optional AI engines: Advanced Studio opens the setup assistant on first start. “Studio only” installs nothing — the core studio records, plays and exports without AI and without internet.')}</p>
            <p>{tr('3. Phone (optional): Connect Phone pairs an Android phone on your home Wi-Fi as a remote, sound pads or an extra microphone.')}</p>
            <p>
              <button type="button" className="child-btn" onClick={() => setParentView('audio')}>{tr('Audio setup')}</button>{' '}
              <button type="button" className="child-btn" onClick={() => setParentView('advanced')}>{tr('Advanced Studio')}</button>{' '}
              <button type="button" className="child-btn" onClick={() => setParentView('connect-phone')}>{tr('Connect Phone')}</button>
            </p>
          </section>
          <section className="child-section" aria-label={tr('Parent PIN')}>
            <h2>{tr('Parent PIN')}</h2>
            <ChangePin />
          </section>
          <section className="child-section" aria-label={tr('About and licence')}>
            <h2>{tr('About')}</h2>
            <p>
              {trf('ScarLiX Music Studio is a child-friendly derivative of {app} by pierrecinema, used under the {license}. The original copyright and licence notices are preserved; see the LICENSE file and {link}.', {
                app: 'AI Music Studio',
                license: 'GNU General Public License v3.0 (GPL-3.0)',
                link: 'github.com/pierrecinema/ai-music-studio'
              })}{' '}
              <button type="button" className="child-link"
                onClick={() => void window.api.shell.openProject('home')}>
                github.com/pierrecinema/ai-music-studio
              </button>
            </p>
            <p>{tr('Advanced Studio and Settings still use the upstream English interface; Child Mode and the Parent screens above are available in Slovak and English.')}</p>
            <p>
              {tr('The PIN is a local gate on this computer account, stored only as a salted scrypt hash. For a stronger boundary, use a separate operating-system account for your child.')}
            </p>
          </section>
        </main>
      )}
    </div>
  )
}
