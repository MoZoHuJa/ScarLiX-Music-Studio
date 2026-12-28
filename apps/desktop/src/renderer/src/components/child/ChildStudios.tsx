// ScarLiX Child Mode studios (Milestone 2): simplified Vocal / Keyboard /
// Beat workflows, a plain track view and a simple export — all over the real
// upstream engine (audio/engine.ts, audio/midiRecord.ts, project store).
// No mock controls: every button plays, records, edits or exports for real,
// and missing hardware (microphone, MIDI keyboard) is said out loud.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { nanoid } from 'nanoid'
import { useProjectStore } from '../../stores/project.store'
import { useAudioStore } from '../../stores/audio.store'
import { useMidiHw } from '../../midi/hardware'
import {
  liveRecording, pause, play, previewNote, previewSample, projectEndBeat,
  renderMix, seek, startRecording, stopPreview
} from '../../audio/engine'
import { connectMidiKeyboards, noteOff, noteOn, startMidiRecording } from '../../audio/midiRecord'
import { audioSettings } from '../../audio/output'
import type { Track } from '../../types'
import { PhoneMicPanel } from '../parent/PhoneMicPanel'
import { tr, trf } from '../../i18n/tr'
import {
  BEAT_CLIP_BEATS, BEAT_PRESETS, BEAT_STEPS, DRUM_PADS, beatClipName,
  beatGridIsEmpty, beatGridToNotes, beatsToSeconds, emptyBeatGrid,
  exportFileName, newChildTrack, notesToBeatGrid, pianoKeys, positionLabel,
  patternClipOf, songEndBeat, takeList, timeLabel, toggleBeatStep, trackKindLabel,
  trackNotes, trackOfKind, trimClipEndPatch, trimClipStartPatch,
  type BeatGrid, type ChildTrackKind
} from './workflow'

/** Find the child's track of this kind, or create it (armed + selected). */
function ensureChildTrack(kind: ChildTrackKind): Track {
  const st = useProjectStore.getState()
  const existing = trackOfKind(st.project, kind)
  if (existing) {
    st.selectTrack(existing.id)
    return existing
  }
  const spec = newChildTrack(kind)
  st.addTrack(spec.type)
  const track = useProjectStore.getState().project.tracks.at(-1)!
  useProjectStore.getState().updateTrack(track.id, { name: spec.name, sound: spec.sound, armed: true })
  useProjectStore.getState().selectTrack(track.id)
  return useProjectStore.getState().project.tracks.find((t) => t.id === track.id)!
}

/** Arm exactly this track for recording (the engine records onto the armed track). */
function armOnly(trackId: string): void {
  const st = useProjectStore.getState()
  for (const t of st.project.tracks) {
    if (t.id === trackId && !t.armed) st.updateTrack(t.id, { armed: true })
    if (t.id !== trackId && t.armed) st.updateTrack(t.id, { armed: false })
  }
  st.selectTrack(trackId)
}

// ── plain track view + position (basic playback view) ────────────────────────

export function SongTracks(): React.ReactElement {
  const project = useProjectStore((s) => s.project)
  const updateTrack = useProjectStore((s) => s.updateTrack)
  const selectTrack = useProjectStore((s) => s.selectTrack)
  const selectedTrackId = useProjectStore((s) => s.selectedTrackId)
  const currentBeat = useAudioStore((s) => s.currentBeat)
  const isPlaying = useAudioStore((s) => s.isPlaying)
  const end = songEndBeat(project)

  return (
    <section className="child-section" aria-label={tr('The tracks in your song')}>
      <h2>{tr('🎚️ Your song’s tracks')}</h2>
      <p role="status">
        {isPlaying ? tr('▶ Playing') : tr('⏸ Stopped')} · {trf('{pos} · {now} of {end}', {
          pos: positionLabel(currentBeat, project.timeSignature?.[0] ?? 4),
          now: timeLabel(beatsToSeconds(currentBeat, project.bpm)),
          end: timeLabel(beatsToSeconds(end, project.bpm))
        })}
        {project.loop?.enabled ? tr(' · 🔁 repeating part is on') : ''}
      </p>
      <div className="child-row">
        <button type="button" className="child-btn" onClick={() => seek(0)}>{tr('⏮ Back to the start')}</button>
      </div>
      {project.tracks.length === 0
        ? <p>{tr('No tracks yet. Make a beat in Beat Studio or play in Keyboard Studio, and your song will grow here.')}</p>
        : (
          <ul className="child-tracks">
            {project.tracks.map((t) => (
              <li key={t.id} className={`child-track${t.id === selectedTrackId ? ' selected' : ''}`}>
                <button type="button" className="child-track-name" onClick={() => selectTrack(t.id)}>
                  <span className="child-track-dot" style={{ background: t.color }} aria-hidden="true" />
                  <span><strong>{t.name}</strong><small>{trf(t.clips.length === 1 ? '{kind} · {count} part' : '{kind} · {count} parts', { kind: trackKindLabel(t), count: t.clips.length })}</small></span>
                </button>
                <button type="button" className="child-btn child-btn-small" aria-pressed={t.muted}
                  onClick={() => updateTrack(t.id, { muted: !t.muted })}>
                  {t.muted ? tr('🔇 Quiet') : tr('🔊 Sound on')}
                </button>
                <button type="button" className="child-btn child-btn-small" aria-pressed={t.soloed}
                  onClick={() => updateTrack(t.id, { soloed: !t.soloed })}>
                  {t.soloed ? tr('⭐ Only this') : tr('☆ Only this')}
                </button>
                <label className="child-volume">
                  <span>{tr('Volume')}</span>
                  <input type="range" min={0} max={1} step={0.01} value={t.volume}
                    aria-label={trf('Volume of {name}', { name: t.name })}
                    onChange={(e) => updateTrack(t.id, { volume: Number(e.target.value) })} />
                </label>
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}

// ── simple export ────────────────────────────────────────────────────────────

export function ExportPanel(): React.ReactElement {
  const project = useProjectStore((s) => s.project)
  const [format, setFormat] = useState<'wav' | 'mp3'>('wav')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string; path?: string } | null>(null)
  const empty = projectEndBeat(project) <= 0

  const run = async (): Promise<void> => {
    setBusy(true); setResult(null); setProgress(0)
    try {
      const out = await window.api.exporter.saveDialog(exportFileName(name.trim() || project.name, format), format)
      if (!out) { setBusy(false); setProgress(null); return }
      const mix = await renderMix({ bits: 16, normalize: true }, (f) => setProgress(f))
      let saved = out
      let note = ''
      if (format === 'wav') {
        await window.api.exporter.write(out, mix.wav)
      } else {
        const r = await window.api.exporter.mp3(mix.wav, out, 320)
        if (!r.ok) {
          saved = out.replace(/\.mp3$/i, '.wav')
          await window.api.exporter.write(saved, mix.wav)
          note = tr(' (MP3 was not possible on this computer, so a WAV file was saved instead.)')
        }
      }
      const file = saved.split(/[\\/]/).pop() ?? saved
      setResult({
        ok: true, path: saved,
        text: trf('🎉 Your song is saved as “{file}” ({length} long).{note} It stays on this computer — nothing was sent anywhere.', { file, length: timeLabel(mix.seconds), note })
      })
    } catch (e) {
      setResult({ ok: false, text: trf('Exporting did not work: {message}. Ask a grown-up to help.', { message: (e as Error).message }) })
    }
    setBusy(false); setProgress(null)
  }

  return (
    <section className="child-section" aria-label={tr('Save your song as a music file')}>
      <h2>{tr('💿 Make a music file of my song')}</h2>
      {empty
        ? <p>{tr('Your song is still empty. Make a beat or play some notes first, then come back here.')}</p>
        : (
          <>
            <p>{tr('Turn your whole song into one music file you can play anywhere.')}</p>
            <div className="child-row">
              <label className="child-label" htmlFor="child-export-name">{tr('File name')}</label>
              <input id="child-export-name" className="child-input" value={name}
                placeholder={project.name} onChange={(e) => setName(e.target.value)} />
              {(['wav', 'mp3'] as const).map((f) => (
                <button key={f} type="button" className={`child-btn${format === f ? ' child-btn-primary' : ''}`}
                  aria-pressed={format === f} onClick={() => setFormat(f)}>
                  {f.toUpperCase()}
                </button>
              ))}
              <button type="button" className="child-btn child-btn-primary" disabled={busy} onClick={() => void run()}>
                {busy ? trf('Making your file… {percent}', { percent: progress !== null ? `${Math.round(progress * 100)}%` : '' }) : tr('✨ Make my music file')}
              </button>
            </div>
            {result && (
              <div className="child-row">
                <p className={`child-message${result.ok ? '' : ' child-message-error'}`} role="status">{result.text}</p>
                {result.ok && result.path && (
                  <>
                    <button type="button" className="child-btn"
                      onClick={() => void previewSample(result.path!)}>{tr('▶ Listen to my file')}</button>
                    <button type="button" className="child-btn" onClick={() => stopPreview()}>{tr('⏹ Stop listening')}</button>
                  </>
                )}
              </div>
            )}
          </>
        )}
    </section>
  )
}

// ── Vocal Studio ─────────────────────────────────────────────────────────────

type MicState = 'checking' | 'none-chosen' | 'none-found' | 'found' | 'unknown'

export function VocalStudio(): React.ReactElement {
  const project = useProjectStore((s) => s.project)
  const updateProject = useProjectStore((s) => s.updateProject)
  const updateClip = useProjectStore((s) => s.updateClip)
  const promoteTake = useProjectStore((s) => s.promoteTake)
  const isRecording = useAudioStore((s) => s.isRecording)
  useAudioStore((s) => s.recTick)                       // redraw the level meter while recording
  const [mic, setMic] = useState<MicState>('checking')
  const [message, setMessage] = useState<string | null>(null)
  const track = trackOfKind(project, 'voice')
  const takes = track ? takeList(track) : []
  const countIn = (project.countIn ?? 0) > 0
  const live = liveRecording()
  const level = live && track && live.trackId === track.id ? (live.peaks.at(-1) ?? 0) : 0

  useEffect(() => {
    let alive = true
    if (audioSettings().inputId === 'none') { setMic('none-chosen'); return }
    navigator.mediaDevices?.enumerateDevices()
      .then((devices) => {
        if (!alive) return
        setMic(devices.some((d) => d.kind === 'audioinput') ? 'found' : 'none-found')
      })
      .catch(() => { if (alive) setMic('unknown') })
    return () => { alive = false }
  }, [])

  const record = async (): Promise<void> => {
    const t = ensureChildTrack('voice')
    armOnly(t.id)
    const problem = await startRecording()
    setMessage(problem
      ? trf('Recording could not start. {problem} A grown-up can set up the microphone in Parent Mode.', { problem })
      : null)
  }

  return (
    <div className="child-panel">
      <section className="child-section" aria-label={tr('Record your voice')}>
        <h2>{tr('🎤 Sing into the microphone')}</h2>
        <p role="status">
          {mic === 'checking' && tr('Looking for a microphone…')}
          {mic === 'found' && tr('🎙️ A microphone is connected. A grown-up chooses which one in Parent Mode.')}
          {mic === 'none-found' && tr('⚠️ No microphone was found on this computer. Connect one, or ask a grown-up to set it up in Parent Mode. You can still listen to takes you already recorded.')}
          {mic === 'none-chosen' && tr('⚠️ No microphone is chosen yet. A grown-up picks one in Parent Mode (Settings → Audio).')}
          {mic === 'unknown' && tr('The microphone could not be checked. A grown-up can set it up in Parent Mode.')}
        </p>
        {!track && (
          <div className="child-row">
            <button type="button" className="child-btn child-btn-primary"
              onClick={() => { ensureChildTrack('voice'); setMessage(tr('Your voice track is ready. Press Record and sing!')) }}>
              {tr('✨ Add my voice track')}
            </button>
          </div>
        )}
        <div className="child-row">
          <button type="button" className="child-btn" aria-pressed={countIn}
            onClick={() => updateProject({ countIn: countIn ? 0 : 1 })}>
            {countIn ? tr('🔢 Count me in: ON (clicks before recording)') : tr('🔢 Count me in: OFF')}
          </button>
          {isRecording
            ? (
              <button type="button" className="child-btn child-btn-record recording" onClick={() => pause()}>
                {tr('⏹ Stop recording')}
              </button>
            )
            : (
              <button type="button" className="child-btn child-btn-record" onClick={() => void record()}>
                {tr('● Record my voice')}
              </button>
            )}
        </div>
        {isRecording && (
          <div className="child-meter" role="status" aria-label={tr('Recording — your voice level')}>
            <span>{tr('● Recording… sing!')}</span>
            <div className="child-meter-bar"><div style={{ width: `${Math.round(level * 100)}%` }} /></div>
          </div>
        )}
        {message && <p className="child-message child-message-error" role="status">{message}</p>}
      </section>

      <PhoneMicPanel parent={false} />

      <section className="child-section" aria-label={tr('Your takes')}>
        <h2>{tr('🎧 Your takes')}</h2>
        {takes.length === 0
          ? <p>{tr('No takes yet. Your recordings will appear here, and you can pick the one you like best. Nothing is ever deleted by itself.')}</p>
          : (
            <ul className="child-list">
              {takes.map((take) => (
                <li key={take.key} className="child-take">
                  <span className="child-take-label">
                    <strong>{take.label}</strong>
                    <small>{trf('{length} long', { length: timeLabel(beatsToSeconds(take.clip.duration, project.bpm)) })}
                      {take.chosen ? tr(' · ⭐ in your song') : tr(' · waiting')}</small>
                  </span>
                  <button type="button" className="child-btn child-btn-small"
                    onClick={() => { seek(take.clip.startTime); void play() }}>
                    {tr('▶ Listen')}
                  </button>
                  {!take.chosen && take.laneId && track && (
                    <button type="button" className="child-btn child-btn-small"
                      onClick={() => { promoteTake(track.id, take.laneId!, take.clip.id); setMessage(trf('“{label}” is in your song now. The other takes are still here.', { label: take.label })) }}>
                      {tr('⭐ Use this take')}
                    </button>
                  )}
                  {take.chosen && track && (
                    <>
                      <button type="button" className="child-btn child-btn-small"
                        onClick={() => {
                          const patch = trimClipStartPatch(take.clip, 0.5, project.bpm)
                          if (patch) { updateClip(track.id, take.clip.id, patch); setMessage(tr('Cut a little from the start. Undo brings it back.')) }
                          else setMessage(tr('This take is too short to cut more from the start.'))
                        }}>
                        {tr('✂️ Cut start')}
                      </button>
                      <button type="button" className="child-btn child-btn-small"
                        onClick={() => {
                          const patch = trimClipEndPatch(take.clip, 0.5)
                          if (patch) { updateClip(track.id, take.clip.id, patch); setMessage(tr('Cut a little from the end. Undo brings it back.')) }
                          else setMessage(tr('This take is too short to cut more from the end.'))
                        }}>
                        {tr('✂️ Cut end')}
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
      </section>
      <SongTracks />
    </div>
  )
}

// ── Keyboard Studio ──────────────────────────────────────────────────────────

const KEYBOARD_SOUNDS: Array<{ sound: NonNullable<Track['sound']>; label: string }> = [
  { sound: 'keys', label: '🎹 Piano' },
  { sound: 'soft', label: '🌊 Soft synth' },
  { sound: 'lead', label: '🚀 Lead' },
  { sound: 'guitar', label: '🎸 Guitar' }
]

export function KeyboardStudio(): React.ReactElement {
  const project = useProjectStore((s) => s.project)
  const updateTrack = useProjectStore((s) => s.updateTrack)
  const isRecording = useAudioStore((s) => s.isRecording)
  const ports = useMidiHw((s) => s.ports)
  const midiAvailable = useMidiHw((s) => s.available)
  const [base, setBase] = useState(48)                    // C3..B4 on screen
  const [held, setHeld] = useState<Set<number>>(new Set())
  const [message, setMessage] = useState<string | null>(null)
  const track = trackOfKind(project, 'keyboard')
  const inputs = ports.filter((p) => p.type === 'input' && p.state === 'connected')
  const notes = track ? trackNotes(track) : []
  const end = Math.max(songEndBeat(project), BEAT_CLIP_BEATS)
  const pitches = notes.map((n) => n.note.pitch)
  const lowPitch = pitches.length ? Math.min(...pitches) : 48
  const highPitch = pitches.length ? Math.max(...pitches) : 71

  useEffect(() => { void connectMidiKeyboards() }, [])

  const press = (pitch: number): void => {
    ensureChildTrack('keyboard')
    setHeld((h) => new Set(h).add(pitch))
    noteOn(pitch, 100)
  }
  const release = (pitch: number): void => {
    setHeld((h) => { const next = new Set(h); next.delete(pitch); return next })
    noteOff(pitch)
  }

  const record = async (): Promise<void> => {
    const t = ensureChildTrack('keyboard')
    armOnly(t.id)
    const problem = await startMidiRecording()
    setMessage(problem ?? tr('Recording! Play the keys — on screen or on your keyboard. Press Stop when you are done.'))
  }

  const keys = pianoKeys(base, 2)
  const whiteCount = keys.filter((k) => !k.black).length

  return (
    <div className="child-panel">
      <section className="child-section" aria-label={tr('Play the keyboard')}>
        <h2>{tr('🎹 Play the keys')}</h2>
        <p role="status">
          {!midiAvailable
            ? tr('⚠️ This computer cannot see MIDI keyboards. The keys on screen still play for real.')
            : inputs.length
              ? trf('🎹 Keyboard connected: {names}. Play it, or use the keys on screen.', { names: inputs.map((p) => p.name).join(', ') })
              : tr('No keyboard is connected yet. Plug one in, or play the keys on screen — they make real sound too.')}
        </p>
        <div className="child-row" role="group" aria-label={tr('Keyboard sound')}>
          {KEYBOARD_SOUNDS.map(({ sound, label }) => (
            <button key={sound} type="button"
              className={`child-btn${track?.sound === sound ? ' child-btn-primary' : ''}`}
              aria-pressed={track?.sound === sound}
              onClick={() => { const t = ensureChildTrack('keyboard'); updateTrack(t.id, { sound }) }}>
              {tr(label)}
            </button>
          ))}
          {isRecording
            ? (
              <button type="button" className="child-btn child-btn-record recording"
                onClick={() => { pause(); setMessage(tr('Done! Your notes are in the song below. Press Play to hear them with the beat.')) }}>
                {tr('⏹ Stop recording')}
              </button>
            )
            : (
              <button type="button" className="child-btn child-btn-record" onClick={() => void record()}>
                {tr('● Record my playing')}
              </button>
            )}
        </div>
        <div className="child-piano-keys" role="group" aria-label={tr('Piano keys')}>
          {keys.filter((k) => !k.black).map((k) => (
            <button key={k.pitch} type="button"
              className={`child-key white${held.has(k.pitch) ? ' held' : ''}`}
              style={{ width: `${100 / whiteCount}%` }}
              aria-label={trf('Play {name}', { name: k.name })}
              onPointerDown={(e) => { e.preventDefault(); press(k.pitch) }}
              onPointerUp={() => release(k.pitch)}
              onPointerLeave={() => { if (held.has(k.pitch)) release(k.pitch) }}>
              <span>{k.name}</span>
            </button>
          ))}
          {keys.filter((k) => k.black).map((k) => (
            <button key={k.pitch} type="button"
              className={`child-key black${held.has(k.pitch) ? ' held' : ''}`}
              style={{ left: `calc(${((k.whiteIndex + 1) / whiteCount) * 100}% - 2.2%)`, width: '4.4%' }}
              aria-label={trf('Play {name}', { name: k.name })}
              onPointerDown={(e) => { e.preventDefault(); press(k.pitch) }}
              onPointerUp={() => release(k.pitch)}
              onPointerLeave={() => { if (held.has(k.pitch)) release(k.pitch) }} />
          ))}
        </div>
        <div className="child-row">
          <button type="button" className="child-btn" disabled={base <= 36}
            onClick={() => setBase((b) => Math.max(36, b - 12))}>{tr('⬅️ Lower keys')}</button>
          <button type="button" className="child-btn" disabled={base >= 72}
            onClick={() => setBase((b) => Math.min(72, b + 12))}>{tr('Higher keys ➡️')}</button>
        </div>
        {message && <p className="child-message" role="status">{message}</p>}
      </section>

      <section className="child-section" aria-label={tr('Your notes')}>
        <h2>{tr('🎼 Your notes')}</h2>
        {notes.length === 0
          ? <p>{tr('No notes in your song yet. Press “Record my playing” and play something!')}</p>
          : (
            <>
              <p>{trf(notes.length === 1 ? '{count} note in your song. Higher blocks are higher notes.' : '{count} notes in your song. Higher blocks are higher notes.', { count: notes.length })}</p>
              <div className="child-roll" aria-hidden="true">
                {notes.map(({ clip, note }) => (
                  <span key={note.id} className="child-roll-note"
                    style={{
                      left: `${((clip.startTime + note.startTime) / end) * 100}%`,
                      width: `${Math.max(1.5, (note.duration / end) * 100)}%`,
                      bottom: `${highPitch === lowPitch ? 45 : ((note.pitch - lowPitch) / (highPitch - lowPitch)) * 85 + 5}%`
                    }} />
                ))}
              </div>
            </>
          )}
      </section>
      <SongTracks />
    </div>
  )
}

// ── Beat Studio ──────────────────────────────────────────────────────────────

const KIT_SOUNDS: Array<{ sound: NonNullable<Track['sound']>; label: string }> = [
  { sound: 'drums', label: '🥁 Drum kit' },
  { sound: 'kit808', label: '🕹️ 808 machine' },
  { sound: 'kit909', label: '⚡ 909 machine' }
]

export function BeatStudio(): React.ReactElement {
  const project = useProjectStore((s) => s.project)
  const updateTrack = useProjectStore((s) => s.updateTrack)
  const updateClip = useProjectStore((s) => s.updateClip)
  const addClip = useProjectStore((s) => s.addClip)
  const duplicateClip = useProjectStore((s) => s.duplicateClip)
  const setLoop = useProjectStore((s) => s.setLoop)
  const isRecording = useAudioStore((s) => s.isRecording)
  const isPlaying = useAudioStore((s) => s.isPlaying)
  const currentBeat = useAudioStore((s) => s.currentBeat)
  const [message, setMessage] = useState<string | null>(null)
  const [padHit, setPadHit] = useState<string | null>(null)
  const track = trackOfKind(project, 'beat')
  const clip = track ? patternClipOf(track) : undefined
  const grid: BeatGrid = useMemo(() => notesToBeatGrid(clip?.notes), [clip?.notes])
  const loopOn = !!project.loop?.enabled
  const playStep = isPlaying && clip && currentBeat >= clip.startTime && currentBeat < clip.startTime + BEAT_CLIP_BEATS
    ? Math.floor((currentBeat - clip.startTime) * 4) % BEAT_STEPS
    : -1
  const padTimer = useRef(0)

  /** Write a grid into the pattern clip (creating track + clip on first use). */
  const writeGrid = (next: BeatGrid): void => {
    const t = ensureChildTrack('beat')
    const notes = beatGridToNotes(next).map((n) => ({ ...n, id: nanoid() }))
    const existing = patternClipOf(useProjectStore.getState().project.tracks.find((x) => x.id === t.id)!)
    if (existing) {
      updateClip(t.id, existing.id, { name: beatClipName(), duration: Math.max(existing.duration, BEAT_CLIP_BEATS), notes })
    } else {
      addClip(t.id, { startTime: 0, duration: BEAT_CLIP_BEATS, notes, name: beatClipName() })
    }
  }

  const hitPad = (padId: string, pitch: number): void => {
    const t = ensureChildTrack('beat')
    setPadHit(padId)
    window.clearTimeout(padTimer.current)
    padTimer.current = window.setTimeout(() => setPadHit(null), 180)
    if (isRecording) { noteOn(pitch, 115); window.setTimeout(() => noteOff(pitch), 120) }
    else void previewNote(pitch, 115, t)
  }

  const recordPads = async (): Promise<void> => {
    const t = ensureChildTrack('beat')
    armOnly(t.id)
    if (!patternClipOf(useProjectStore.getState().project.tracks.find((x) => x.id === t.id)!)) {
      writeGrid(emptyBeatGrid())
    }
    const fresh = useProjectStore.getState().project.tracks.find((x) => x.id === t.id)!
    const pattern = patternClipOf(fresh)!
    useProjectStore.getState().selectClip(pattern.id)
    seek(pattern.startTime)
    const problem = await startMidiRecording()
    setMessage(problem ?? tr('Recording your pads into the beat! Tap the big pads, then press Stop.'))
  }

  return (
    <div className="child-panel">
      <section className="child-section" aria-label={tr('Drum pads')}>
        <h2>{tr('🥁 Tap the drums')}</h2>
        <div className="child-pads">
          {DRUM_PADS.map((pad) => (
            <button key={pad.id} type="button"
              className={`child-pad${padHit === pad.id ? ' hit' : ''}`}
              aria-label={trf('Play {label}', { label: tr(pad.label) })}
              onPointerDown={(e) => { e.preventDefault(); hitPad(pad.id, pad.pitch) }}>
              <span className="child-pad-icon" aria-hidden="true">{pad.icon}</span>
              <span>{tr(pad.label)}</span>
            </button>
          ))}
        </div>
        <div className="child-row" role="group" aria-label={tr('Drum sound')}>
          {KIT_SOUNDS.map(({ sound, label }) => (
            <button key={sound} type="button"
              className={`child-btn${track?.sound === sound ? ' child-btn-primary' : ''}`}
              aria-pressed={track?.sound === sound}
              onClick={() => { const t = ensureChildTrack('beat'); updateTrack(t.id, { sound }) }}>
              {tr(label)}
            </button>
          ))}
          {isRecording
            ? (
              <button type="button" className="child-btn child-btn-record recording"
                onClick={() => { pause(); setMessage(tr('Done! Your pad hits are in the beat squares below.')) }}>
                {tr('⏹ Stop recording')}
              </button>
            )
            : (
              <button type="button" className="child-btn child-btn-record" onClick={() => void recordPads()}>
                {tr('● Record my pads')}
              </button>
            )}
        </div>
        {message && <p className="child-message" role="status">{message}</p>}
      </section>

      <section className="child-section" aria-label={tr('Beat pattern')}>
        <h2>{tr('🎛️ Build your beat')}</h2>
        <p>{tr('Tap a square to turn that drum on or off. Each row is one drum, each column is a moment in the bar. Press Play at the top to hear it with your song.')}</p>
        <div className="child-steps" role="group" aria-label={tr('Step sequencer')}>
          {DRUM_PADS.map((pad, row) => (
            <div key={pad.id} className="child-step-row">
              <span className="child-step-label"><span aria-hidden="true">{pad.icon}</span> {tr(pad.label)}</span>
              {Array.from({ length: BEAT_STEPS }, (_, step) => (
                <button key={step} type="button"
                  className={`child-step${grid[row][step] ? ' on' : ''}${step % 4 === 0 ? ' beat-start' : ''}${step === playStep ? ' playing' : ''}`}
                  aria-pressed={grid[row][step]}
                  aria-label={trf(grid[row][step] ? '{label} step {step} on' : '{label} step {step} off', { label: tr(pad.label), step: step + 1 })}
                  onClick={() => writeGrid(toggleBeatStep(grid, row, step))} />
              ))}
            </div>
          ))}
        </div>
        <div className="child-row">
          {BEAT_PRESETS.map((preset) => (
            <button key={preset.id} type="button" className="child-btn"
              onClick={() => {
                if (!beatGridIsEmpty(grid) && !window.confirm(tr('Replace your beat with this ready-made one? Undo can bring yours back.'))) return
                writeGrid(preset.grid)
                setMessage(trf('{label} loaded. Press Play, then change any squares you like!', { label: tr(preset.label) }))
              }}>
              ✨ {tr(preset.label)}
            </button>
          ))}
          <button type="button" className="child-btn" disabled={beatGridIsEmpty(grid)}
            onClick={() => {
              if (!window.confirm(tr('Clear the whole beat? Undo can bring it back.'))) return
              writeGrid(emptyBeatGrid())
              setMessage(tr('Beat cleared. Tap squares to make a new one.'))
            }}>
            {tr('🧹 Clear beat')}
          </button>
          <button type="button" className="child-btn" aria-pressed={loopOn}
            onClick={() => {
              const start = clip?.startTime ?? 0
              setLoop({ start, end: start + BEAT_CLIP_BEATS, enabled: !loopOn })
              setMessage(!loopOn ? tr('🔁 Your beat will repeat while the song plays.') : tr('Repeat is off.'))
            }}>
            {loopOn ? tr('🔁 Repeat my beat: ON') : tr('🔁 Repeat my beat: OFF')}
          </button>
          {track && clip && (
            <button type="button" className="child-btn"
              onClick={() => { duplicateClip(track.id, clip.id); setMessage(tr('Your beat now plays twice as long.')) }}>
              {tr('➕ Make it longer')}
            </button>
          )}
        </div>
      </section>
      <SongTracks />
    </div>
  )
}
