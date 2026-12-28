// SK/EN switch, shown in the Child Mode header, on the Parent PIN gate and
// in the Parent Mode header. Slovak is the default; switching applies
// immediately and persists (see i18n/language.ts).
import React from 'react'
import { useUIStore } from '../../stores/ui.store'
import { setScarlixLanguage, type ScarlixLanguage } from '../../i18n/language'
import { tr } from '../../i18n/tr'

export function LanguageSwitch(): React.ReactElement {
  const language = useUIStore((s) => s.language)
  const active: ScarlixLanguage = language === 'en' ? 'en' : 'sk'
  return (
    <div className="child-lang-switch" role="group" aria-label={tr('Language')}>
      {(['sk', 'en'] as const).map((lang) => (
        <button
          key={lang}
          type="button"
          className={`child-btn child-btn-small${active === lang ? ' child-btn-primary' : ''}`}
          aria-pressed={active === lang}
          onClick={() => setScarlixLanguage(lang)}
        >
          {lang === 'sk' ? 'SK Slovenčina' : 'EN English'}
        </button>
      ))}
    </div>
  )
}
