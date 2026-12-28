// ScarLiX Child Mode shell (Milestone 1, spec §2.1/§3).
// A simple home screen with the six spaces, big touch-friendly controls and
// a plain-language transport. Milestone 2 gave Vocal/Keyboard/Beat their
// own simplified workflows (ChildStudios.tsx) over the real upstream
// engine; Sound Lab still embeds the upstream samples surface. No mock
// buttons; what is not ready yet is labelled as such (spaces.ts).
// Technical setup, API keys, model paths and network settings are not
// reachable here; they live in Parent Mode.
import React, { useEffect, useState } from 'react'
import { useUIStore } from '../../stores/ui.store'
import { useProjectStore } from '../../stores/project.store'
import { useAudioStore } from '../../stores/audio.store'
import { useMasteringStore } from '../../stores/mastering.store'
import { CHILD_SPACES, spaceById, type ChildSpace } from './spaces'
import { newProject, openProject, recentProjects, saveProject } from '../../project/io'
import { pause, play, stopByChoice } from '../../audio/engine'
import { startAnyRecording } from '../../audio/midiRecord'
import { historySize, undo } from '../../shortcuts/history'
import { SamplesTab } from '../library/SamplesTab'
import { BeatStudio, ExportPanel, KeyboardStudio, SongTracks, VocalStudio } from './ChildStudios'
import { LanguageSwitch } from './LanguageSwitch'
import { tr, trf } from '../../i18n/tr'

const fileLabel = (path: string): string =>
  (path.split(/[\\/]/).pop() ?? path).replace(/\.ams$/i, '')

function ChildHeader(): React.ReactElement {
  const childSpace = useUIStore((s) => s.childSpace)
  const goChildHome = useUIStore((s) => s.goChildHome)
  const requestParentMode = useUIStore((s) => s.requestParentMode)
  const projectName = useProjectStore((s) => s.project.name)
  const dirty = useProjectStore((s) => s.dirty)
  const isPlaying = useAudioStore((s) => s.isPlaying)
  const isRecording = useAudioStore((s) => s.isRecording)
  useProjectStore((s) => s.project) // re-render for undo availability
  const canUndo = historySize().undo > 0
  // paired-phone indicator (Milestone 4): read-only, set up in Parent Mode
  const [connectedPhones, setConnectedPhones] = useState<string[]>([])
  const [phonePads, setPhonePads] = useState<{ recording: boolean; banks: string[] }>({ recording: false, banks: [] })
  useEffect(() => {
    const api = window.api.companion
    if (!api) return
    let alive = true
    const poll = async (): Promise<void> => {
      try {
        const state = await api.publicState()
        if (alive) {
          setConnectedPhones(state.connectedDevices)
          setPhonePads({ recording: state.padRecording, banks: state.phoneBanks })
        }
      } catch { /* indicator only */ }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 2000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])

  const toggleRecord = async (): Promise<void> => {
    if (isRecording) { pause(); return }
    const problem = await startAnyRecording()
    if (problem) window.alert(problem)
  }

  return (
    <header className="child-header">
      <button type="button" className="child-brand" onClick={goChildHome} aria-label={tr('ScarLiX Music Studio home')}>
        <span aria-hidden="true">🎶</span> ScarLiX Music Studio
      </button>
      <div className="child-song" role="status">
        <strong>{projectName === 'Untitled Project' ? tr('Untitled Project') : projectName}</strong>
        <span>{isRecording ? tr('● Recording…') : dirty ? tr('Not saved yet') : tr('Saved')}</span>
        {connectedPhones.length > 0 && (
          <span aria-label={trf('Phone connected: {names}', { names: connectedPhones.join(', ') })}>
            📱 {connectedPhones.join(', ')}
            {phonePads.banks.length > 0 ? ` · 🥁 ${phonePads.banks.join(', ')}` : ''}
            {phonePads.recording ? tr(' · ● pads recording into the song') : ''}
          </span>
        )}
      </div>
      <div className="child-transport" role="group" aria-label={tr('Play controls')}>
        <button type="button" className="child-btn" onClick={() => void undo()} disabled={!canUndo}>
          {tr('↩ Undo')}
        </button>
        <button type="button" className="child-btn child-btn-primary"
          onClick={() => (isPlaying ? pause() : void play())} aria-pressed={isPlaying}>
          {isPlaying ? tr('⏸ Pause') : tr('▶ Play')}
        </button>
        <button type="button" className="child-btn" onClick={() => stopByChoice()}>{tr('⏹ Stop')}</button>
        <button type="button" className={`child-btn child-btn-record${isRecording ? ' recording' : ''}`}
          onClick={() => void toggleRecord()} aria-pressed={isRecording}>
          {isRecording ? tr('⏹ Stop recording') : tr('● Record')}
        </button>
      </div>
      {childSpace !== 'home' && (
        <button type="button" className="child-btn" onClick={goChildHome}>{tr('⌂ Home')}</button>
      )}
      <button type="button" className="child-btn child-btn-parent" onClick={requestParentMode}>
        {tr('🔒 Parent Mode')}
      </button>
      <LanguageSwitch />
    </header>
  )
}

function ChildHome(): React.ReactElement {
  const openChildSpace = useUIStore((s) => s.openChildSpace)
  return (
    <main className="child-home">
      <h1>{tr('What do you want to make today?')}</h1>
      <div className="child-grid">
        {CHILD_SPACES.map((space) => (
          <button key={space.id} type="button" className="child-card"
            style={{ ['--space-color' as string]: space.color }}
            onClick={() => openChildSpace(space.id)}>
            <span className="child-card-icon" aria-hidden="true">{space.icon}</span>
            <span className="child-card-label">{tr(space.label)}</span>
            <span className="child-card-tagline">{tr(space.tagline)}</span>
            {space.availability === 'partial' && <span className="child-card-badge">{tr('Partly ready')}</span>}
          </button>
        ))}
      </div>
    </main>
  )
}

function MySongs(): React.ReactElement {
  const projectName = useProjectStore((s) => s.project.name)
  const dirty = useProjectStore((s) => s.dirty)
  const updateProject = useProjectStore((s) => s.updateProject)
  const [nameDraft, setNameDraft] = useState('')
  const [recent, setRecent] = useState<string[]>(() => recentProjects())
  const [message, setMessage] = useState<string | null>(null)

  const refresh = (): void => setRecent(recentProjects())

  // Never silently discard unsaved work (spec §2.1): offer to save first.
  const guardUnsaved = async (): Promise<boolean> => {
    if (!useProjectStore.getState().dirty) return true
    if (window.confirm(tr('Your song has changes that are not saved yet. Save it first?'))) {
      const ok = await saveProject()
      refresh()
      if (!ok) { setMessage(tr('Your song was not saved, so nothing was changed.')); return false }
      return true
    }
    return window.confirm(tr('Really leave this song without saving? Your unsaved changes will be lost.'))
  }

  const open = async (path?: string): Promise<void> => {
    if (!(await guardUnsaved())) return
    const result = await openProject(path)
    if (result.ok) {
      setMessage(result.missing?.length
        ? tr('Song opened, but some sound files are missing. Ask a grown-up to help find them.')
        : tr('Song opened. Have fun!'))
    } else if (result.message) {
      setMessage(tr('That song could not be opened. Ask a grown-up to help.'))
    }
    refresh()
  }

  return (
    <div className="child-panel">
      <section className="child-section" aria-label={tr('Your song now')}>
        <h2>{trf('Your song now: {name}', { name: projectName })}</h2>
        <p>{dirty ? tr('You have changes that are not saved yet.') : tr('Everything is saved.')}</p>
        <div className="child-row">
          <label className="child-label" htmlFor="child-song-name">{tr('Song name')}</label>
          <input id="child-song-name" className="child-input" value={nameDraft}
            placeholder={projectName} onChange={(e) => setNameDraft(e.target.value)} />
          <button type="button" className="child-btn" disabled={!nameDraft.trim()}
            onClick={() => { updateProject({ name: nameDraft.trim() }); setNameDraft(''); setMessage(tr('Name changed. Remember to save your song.')) }}>
            {tr('Change name')}
          </button>
        </div>
        <div className="child-row">
          <button type="button" className="child-btn child-btn-primary"
            onClick={() => void saveProject().then((ok) => { setMessage(ok ? tr('Song saved!') : null); refresh() })}>
            {tr('💾 Save my song')}
          </button>
          <button type="button" className="child-btn"
            onClick={() => void guardUnsaved().then(async (ok) => {
              if (!ok) return
              if (await newProject()) setMessage(tr('A brand new song. What will it sound like?'))
              refresh()
            })}>
            {tr('✨ New song')}
          </button>
          <button type="button" className="child-btn" onClick={() => void open()}>{tr('📂 Open a song')}</button>
        </div>
        {message && <p className="child-message" role="status">{message}</p>}
      </section>
      <section className="child-section" aria-label={tr('Songs you opened before')}>
        <h2>{tr('Songs you opened before')}</h2>
        {recent.length === 0
          ? <p>{tr('No songs yet. Make your first one with “New song”.')}</p>
          : (
            <ul className="child-list">
              {recent.map((path) => (
                <li key={path}>
                  <button type="button" className="child-btn child-btn-wide" onClick={() => void open(path)}>
                    🎵 {fileLabel(path)}
                  </button>
                </li>
              ))}
            </ul>
          )}
      </section>
      <SongTracks />
      <ExportPanel />
    </div>
  )
}

function AlbumOverview(): React.ReactElement {
  const album = useMasteringStore((s) => s.album)
  const requestParentMode = useUIStore((s) => s.requestParentMode)
  return (
    <div className="child-panel">
      <section className="child-section" aria-label={tr('Your album')}>
        <h2>{album.title ? `💿 ${album.title}` : tr('Your album has no name yet')}</h2>
        {album.artist && <p>{trf('By {artist}', { artist: album.artist })}</p>}
        {album.songs.length === 0
          ? <p>{tr('No songs in the album yet. When your songs are finished, a grown-up can help you put them here.')}</p>
          : (
            <ol className="child-list">
              {album.songs.map((song, i) => (
                <li key={song.path} className="child-list-item">{i + 1}. 🎵 {song.name}</li>
              ))}
            </ol>
          )}
        <button type="button" className="child-btn" onClick={requestParentMode}>
          {tr('🔒 Ask a grown-up (Parent Mode)')}
        </button>
      </section>
    </div>
  )
}

function SpaceSurface({ space }: { space: ChildSpace }): React.ReactElement {
  switch (space.surface) {
    case 'my-songs':
      return <MySongs />
    case 'album-overview':
      return <AlbumOverview />
    case 'samples':
      return <div className="child-embed"><SamplesTab manageFolders={false} /></div>
    case 'vocal-studio':
      return <VocalStudio />
    case 'keyboard-studio':
      return <KeyboardStudio />
    case 'beat-studio':
      return <BeatStudio />
  }
}

export function ChildShell(): React.ReactElement {
  useUIStore((s) => s.language) // re-render in the chosen language
  const childSpace = useUIStore((s) => s.childSpace)
  const space = childSpace === 'home' ? null : spaceById(childSpace)
  return (
    <div className="child-shell">
      <ChildHeader />
      {space === null ? <ChildHome /> : (
        <main className="child-space">
          <div className="child-space-head">
            <h1><span aria-hidden="true">{space.icon}</span> {tr(space.label)}</h1>
            {space.note && <p>{tr(space.note)}</p>}
          </div>
          <SpaceSurface space={space} />
        </main>
      )}
    </div>
  )
}
