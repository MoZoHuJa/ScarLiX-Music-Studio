import { BrowserWindow, ipcMain } from 'electron'
import log from 'electron-log'

// ScarLiX Music Studio has no release channel of its own yet, so automatic
// updates are disabled on purpose: the upstream feed
// (pierrecinema/ai-music-studio) must never replace this derivative with an
// upstream build. When a ScarLiX release channel exists, restore the
// electron-updater wiring here and add the matching `publish` config to
// apps/desktop/package.json. Until then updates are manual: install the new
// ScarLiX package over the old one; projects and settings are preserved.
export const UPDATES_DISABLED_MESSAGE =
  'Automatic updates are not configured for ScarLiX Music Studio yet. Install a newer ScarLiX package manually; your projects and settings are preserved.'

export function setupUpdater(win: BrowserWindow, _stopBackend: () => Promise<void>): void {
  const sendError = (): void => {
    log.info('update check skipped: no ScarLiX release channel configured')
    if (!win.isDestroyed()) win.webContents.send('update:error', UPDATES_DISABLED_MESSAGE)
  }
  ipcMain.handle('updater:check', () => sendError())
  ipcMain.handle('updater:download', () => sendError())
  ipcMain.handle('updater:install', () => sendError())
}
