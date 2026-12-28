// ScarLiX language choice: Slovak is the default on first launch (the app is
// made for a Slovak child first); the SK/EN switch persists and applies
// immediately, without a restart. The choice is kept in its own storage key
// so an upstream default persisted earlier ('en' in ams-ui/ams-language,
// never actively chosen) does not override the Slovak first launch.
import i18n from './index'
import { useUIStore } from '../stores/ui.store'

export type ScarlixLanguage = 'sk' | 'en'

export const LANGUAGE_STORAGE_KEY = 'scarlix-language'

export function storedLanguage(): ScarlixLanguage {
  try {
    return localStorage.getItem(LANGUAGE_STORAGE_KEY) === 'en' ? 'en' : 'sk'
  } catch {
    return 'sk'
  }
}

export function currentLanguage(): ScarlixLanguage {
  return (i18n.language || 'sk').slice(0, 2) === 'en' ? 'en' : 'sk'
}

/** Switch SK/EN everywhere at once: i18next (upstream tr()/t()), the UI
 *  store (re-renders the ScarLiX shells) and persisted storage. */
export function setScarlixLanguage(lang: ScarlixLanguage): void {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lang)
    localStorage.setItem('ams-language', lang)
  } catch { /* storage unavailable: the switch still applies for this session */ }
  useUIStore.getState().setLanguage(lang)
  void i18n.changeLanguage(lang)
}
