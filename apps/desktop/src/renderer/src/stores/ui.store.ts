import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** look of the app: light / dark, or one of the layouts that change more than the colours (Settings → Appearance) */
export type Theme = 'dark' | 'light' | 'rack'
import type { View } from '../types'
import type { ChildSpaceId, ParentView, ShellMode } from '../components/child/spaces'

interface UIState {
  // ScarLiX shell (Milestone 1): Child Mode is the default on every launch;
  // Parent Mode needs a verified PIN (main process) each session.
  mode: ShellMode
  childSpace: ChildSpaceId | 'home'
  parentView: ParentView
  parentUnlocked: boolean
  openChildSpace: (space: ChildSpaceId) => void
  goChildHome: () => void
  requestParentMode: () => void
  unlockParentMode: () => void
  backToChildMode: () => void
  setParentView: (view: ParentView) => void
  activeView: View
  theme: Theme
  sidebarWidth: number
  timelineHeight: number
  pianoRollVisible: boolean
  zoom: number
  scrollX: number
  scrollY: number
  language: string
  sidebarOpen: boolean
  shortcutPreset: 'ableton' | 'cubase'
  customKeys: Record<string, string[]>     // the user's own extra keys per action (Settings → Shortcuts)
  pianoTool: 'draw' | 'select' | 'erase'
  pianoZoom: number
  grid: string          // id of a grid size (see edit/grid.ts)
  snap: boolean         // snap to the grid while moving, trimming and drawing
  tool: 'pointer' | 'scissors'   // the Studio's tool: select and move, or cut clips with a click
  singingToMidi: boolean          // the Vocal Editor turns the selected audio clip into a melody when it opens
  createPrefill: { prompt: string; lyrics: string; seed: number | null; more?: boolean; title?: string; settings?: Record<string, unknown> | null } | null   // Create music opens with these (from the Library)
  setCreatePrefill: (p: { prompt: string; lyrics: string; seed: number | null; more?: boolean; title?: string; settings?: Record<string, unknown> | null } | null) => void
  setSingingToMidi: (on: boolean) => void
  libraryTab: 'tracks' | 'stems' | 'samples'   // open tab of the Library (other views can open it on a tab)
  panelHeight: number   // the panel under the Studio (mixer, piano roll, ...): drag its top edge
  chatOpen: boolean     // the AI assistant panel on the right
  aiTrackId?: string    // AI Instruments: the MIDI track to start with (set by the Channel tab)
  setChatOpen: (open: boolean) => void
  setPanelHeight: (h: number) => void

  setLibraryTab: (tab: 'tracks' | 'stems' | 'samples') => void

  setGrid: (id: string) => void
  toggleSnap: () => void
  setTool: (tool: 'pointer' | 'scissors') => void
  setShortcutPreset: (p: 'ableton' | 'cubase') => void
  setCustomKeys: (k: Record<string, string[]>) => void
  setPianoTool: (t: 'draw' | 'select' | 'erase') => void
  setPianoZoom: (z: number) => void
  toggleSidebar: () => void
  previousView: View
  closeSettings: () => void
  setActiveView: (view: View) => void
  setTheme: (theme: Theme) => void
  setLanguage: (lang: string) => void
  setZoom: (z: number) => void
  setScroll: (x: number, y: number) => void
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      mode: 'child',
      childSpace: 'home',
      parentView: 'home',
      parentUnlocked: false,
      openChildSpace: (childSpace) => set({ mode: 'child', childSpace }),
      goChildHome: () => set({ mode: 'child', childSpace: 'home' }),
      // entering Parent Mode always goes through the PIN gate first
      requestParentMode: () => set({ mode: 'parent', parentUnlocked: false, parentView: 'home' }),
      unlockParentMode: () => set({ mode: 'parent', parentUnlocked: true, parentView: 'home' }),
      // leaving Parent Mode locks it again; no restart needed either way
      backToChildMode: () => {
        // also lock Parent Mode in the main process (companion admin IPC)
        if (typeof window !== 'undefined') void window.api.parent?.lock?.().catch(() => undefined)
        set({ mode: 'child', parentUnlocked: false, parentView: 'home', childSpace: 'home' })
      },
      setParentView: (parentView) => set((s) => (s.mode === 'parent' && s.parentUnlocked ? { parentView } : s)),
      activeView: 'timeline',
      libraryTab: 'tracks',
      panelHeight: 320,
      setPanelHeight: (panelHeight) => set({ panelHeight }),
      setLibraryTab: (libraryTab) => set({ libraryTab }),
      theme: 'dark',
      sidebarWidth: 220,
      timelineHeight: 240,
      pianoRollVisible: true,
      zoom: 1,
      scrollX: 0,
      scrollY: 0,
      // ScarLiX: Slovak by default; only an explicit EN choice (persisted
      // by the SK/EN switch) starts in English
      language: (() => { try { const s = localStorage.getItem('scarlix-language'); return s === 'sk' || s === 'en' ? s : localStorage.getItem('ams-language') ?? 'sk' } catch { return 'sk' } })(),
      sidebarOpen: true,
      shortcutPreset: 'ableton',
      customKeys: {},
      pianoTool: 'draw',
      pianoZoom: 1,
      grid: '1/16',
      snap: true,
      tool: 'pointer',
      singingToMidi: false,
      createPrefill: null,

      setGrid: (grid) => set({ grid }),
      toggleSnap: () => set((s) => ({ snap: !s.snap })),
      setTool: (tool) => set({ tool }),
      setSingingToMidi: (singingToMidi) => set({ singingToMidi }),
      setCreatePrefill: (createPrefill) => set({ createPrefill }),
      chatOpen: true,
      setChatOpen: (chatOpen) => set({ chatOpen }),
      setShortcutPreset: (shortcutPreset) => set({ shortcutPreset }),
      setCustomKeys: (customKeys) => set({ customKeys }),
      setPianoTool: (pianoTool) => set({ pianoTool }),
      setPianoZoom: (pianoZoom) => set({ pianoZoom: Math.min(4, Math.max(0.25, pianoZoom)) }),
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      previousView: 'timeline',
      // remember where we came from so Settings can be closed again (never Settings itself)
      setActiveView: (activeView) =>
        set((s) => ({
          activeView,
          previousView: s.activeView !== activeView && s.activeView !== 'settings' ? s.activeView : s.previousView
        })),
      closeSettings: () =>
        set((s) => (s.activeView === 'settings' ? { activeView: s.previousView || 'timeline' } : s)),
      setTheme: (theme) => set({ theme }),
      setLanguage: (language) => set({ language }),
      setZoom: (zoom) => set({ zoom }),
      setScroll: (scrollX, scrollY) => set({ scrollX, scrollY })
    }),
    {
      name: 'ams-ui',
      // the Analog console look (0.70.1) and the Swiss look (1.0.72) were removed: whoever had them gets Dark
      merge: (saved, cur) => {
        const s = { ...cur, ...(saved as Partial<UIState>) }
        if (!['dark', 'light', 'rack'].includes(s.theme)) s.theme = 'dark'
        // ScarLiX: every launch starts in Child Mode with Parent Mode locked,
        // whatever was persisted last session (spec §2.1/§2.2)
        s.mode = 'child'
        s.childSpace = 'home'
        s.parentView = 'home'
        s.parentUnlocked = false
        // the SK/EN choice lives in its own key; an old persisted upstream
        // default ('en') must not override the Slovak first launch
        try { const sc = localStorage.getItem('scarlix-language'); s.language = sc === 'sk' || sc === 'en' ? sc : localStorage.getItem('ams-language') ?? 'sk' } catch { s.language = 'sk' }
        return s
      }
    }
  )
)
