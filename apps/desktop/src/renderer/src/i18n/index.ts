import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

import en from './locales/en.json'
import de from './locales/de.json'
import fr from './locales/fr.json'
import es from './locales/es.json'
import it from './locales/it.json'
import pt from './locales/pt.json'
import zh from './locales/zh.json'
import ru from './locales/ru.json'

// ScarLiX: Slovak is the default language on first launch; the SK/EN switch
// persists its choice in 'scarlix-language' (see ./language.ts). Upstream
// screens without a Slovak table fall back to English.
const storedScarlixLanguage = (): string => {
  try {
    const scarlix = localStorage.getItem('scarlix-language')
    if (scarlix === 'sk' || scarlix === 'en') return scarlix
    // a language actively chosen in upstream Settings is respected;
    // with no choice at all, Slovak is the first-launch default
    return localStorage.getItem('ams-language') ?? 'sk'
  } catch {
    return 'sk'
  }
}

i18n
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      de: { translation: de },
      fr: { translation: fr },
      es: { translation: es },
      it: { translation: it },
      pt: { translation: pt },
      zh: { translation: zh },
      ru: { translation: ru }
    },
    lng: storedScarlixLanguage(),
    fallbackLng: 'en',
    interpolation: { escapeValue: false }
  })

export default i18n
