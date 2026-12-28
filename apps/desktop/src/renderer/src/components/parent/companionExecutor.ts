// Mobile Companion command executor (Milestones 4–5): runs in the renderer
// whatever mode is on screen, because a paired phone controls the session
// while the child is in Child Mode. Commands arrive already authenticated,
// role-checked, schema-validated and (for pads) resolved against the
// desktop-owned banks by the main process (companion.ts); this layer only
// maps them onto the real upstream engine, exactly like the Child Mode
// transport buttons do. Pad sounds always play on the desktop; when the
// parent enabled pad recording, the event is also captured into the
// project as ordinary notes/clips (padRecording.ts). It also reports
// studio status back so the phone can show song name and state.
import { nanoid } from 'nanoid'
import { pause, play, previewNote, previewSample, stopByChoice } from '../../audio/engine'
import { noteOff, noteOn, startAnyRecording } from '../../audio/midiRecord'
import { markStep } from '../../shortcuts/history'
import { useAudioStore } from '../../stores/audio.store'
import { useProjectStore } from '../../stores/project.store'
import type { Track } from '../../types'
import { applyPadEvent } from './padRecording'
import { phoneMicRecording } from './phoneMic'
import { tr, trf } from '../../i18n/tr'

function currentStatus(): CompanionStatusReport {
  const project = useProjectStore.getState().project
  const audio = useAudioStore.getState()
  return {
    songName: project.name,
    isPlaying: audio.isPlaying,
    isRecording: audio.isRecording,
    armed: project.tracks.some((t) => t.armed),
    countInBars: project.countIn ?? 0,
    currentBeat: audio.currentBeat,
    micRecording: phoneMicRecording()
  }
}

/** A drum track with this kit to preview through, if the song has one. */
function kitTrack(kit: 'drums' | 'kit808' | 'kit909'): Track {
  const existing = useProjectStore.getState().project.tracks.find(
    (t) => (t.type === 'midi' || t.type === 'instrument') && t.sound === kit && !t.instrument)
  if (existing) return existing
  // a throwaway track shape so the preview uses the chosen kit's timbre
  // without adding anything to the song
  return {
    id: 'companion-pad-preview', name: tr('Phone pads'), type: 'midi', color: '#e11d48',
    volume: 0.8, pan: 0, muted: false, soloed: false, clips: [], sound: kit
  }
}

async function executePad(command: CompanionPadCommand): Promise<{ ok: boolean; error?: string }> {
  const audio = useAudioStore.getState()
  const atBeat = audio.currentBeat
  const { pad } = command
  let sampleSeconds: number | undefined

  if (pad.kind === 'sample') {
    if (!pad.samplePath) return { ok: false, error: trf('The sample for “{label}” is missing on the studio computer.', { label: pad.label }) }
    const preview = await previewSample(pad.samplePath)
    if (!preview) return { ok: false, error: trf('The sample for “{label}” could not be played.', { label: pad.label }) }
    sampleSeconds = preview.seconds
  } else {
    const pitch = pad.pitch ?? 36
    if (!command.record && audio.isRecording) {
      // live MIDI recording already captures this through the armed track
      noteOn(pitch, command.velocity)
      window.setTimeout(() => noteOff(pitch), 120)
    } else {
      await previewNote(pitch, command.velocity, kitTrack(pad.kit ?? 'drums'))
    }
  }

  if (command.record) {
    const store = useProjectStore.getState()
    const next = applyPadEvent(store.project, {
      bankId: command.bankId,
      bankLabel: command.bankLabel,
      pad,
      velocity: command.velocity,
      atBeat,
      quantize: command.quantize,
      sampleSeconds
    }, nanoid)
    if (next !== store.project) {
      markStep() // one captured pad event = one Undo step
      store.setProject(next)
    }
  }
  return { ok: true }
}

async function execute(
  command: { type: string } & Partial<Omit<CompanionPadCommand, 'type'>>
): Promise<{ ok: boolean; error?: string }> {
  const audio = useAudioStore.getState()
  switch (command.type) {
    case 'play':
      if (!audio.isPlaying) await play()
      return { ok: true }
    case 'pause':
      pause()
      return { ok: true }
    case 'stop':
      stopByChoice()
      return { ok: true }
    case 'record-start': {
      if (audio.isRecording) return { ok: true }
      const problem = await startAnyRecording()
      return problem ? { ok: false, error: problem } : { ok: true }
    }
    case 'record-stop':
      // same stop path as the Child Mode transport (pause ends recording)
      if (audio.isRecording) pause()
      return { ok: true }
    case 'count-in-toggle': {
      const project = useProjectStore.getState().project
      useProjectStore.getState().updateProject({ countIn: (project.countIn ?? 0) > 0 ? 0 : 1 })
      return { ok: true }
    }
    case 'pad': {
      if (!command.pad || !command.bankId || !command.bankLabel) {
        return { ok: false, error: tr('Unknown pad.') }
      }
      return executePad(command as CompanionPadCommand)
    }
    default:
      return { ok: false, error: tr('Unknown command.') }
  }
}

/** Start listening for companion commands and reporting status. */
export function startCompanionExecutor(): () => void {
  const api = window.api.companion
  if (!api) return () => undefined
  const report = (): void => {
    void api.reportStatus(currentStatus()).catch(() => undefined)
  }
  report()
  const timer = window.setInterval(report, 1000)
  const off = api.onCommand(({ id, command }) => {
    void (async () => {
      let result: { ok: boolean; error?: string }
      try {
        result = await execute(command)
      } catch {
        result = { ok: false, error: tr('The studio could not do that.') }
      }
      report()
      await api.commandDone(id, result).catch(() => undefined)
    })()
  })
  return () => {
    window.clearInterval(timer)
    off()
  }
}
