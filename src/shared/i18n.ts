import en from './translations.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import de from './locales/de.json'
import pt from './locales/pt.json'
import nl from './locales/nl.json'
import pl from './locales/pl.json'
import ru from './locales/ru.json'
import ja from './locales/ja.json'
import zh from './locales/zh.json'

export const LANGUAGE_CODES = ['en', 'it', 'es', 'fr', 'de', 'pt', 'nl', 'pl', 'ru', 'ja', 'zh'] as const

export type Language = (typeof LANGUAGE_CODES)[number]

export interface LanguageOption {
  value: Language
  label: string
}

/** Native names, so a user can find their own language without knowing English. */
export const LANGUAGES: LanguageOption[] = [
  { value: 'en', label: 'English' },
  { value: 'it', label: 'Italiano' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'pt', label: 'Português' },
  { value: 'nl', label: 'Nederlands' },
  { value: 'pl', label: 'Polski' },
  { value: 'ru', label: 'Русский' },
  { value: 'ja', label: '日本語' },
  { value: 'zh', label: '简体中文' }
]

/** English names used in prompts and dates. */
export const LANGUAGE_NAMES: Record<Language, string> = {
  en: 'English',
  it: 'Italian',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  nl: 'Dutch',
  pl: 'Polish',
  ru: 'Russian',
  ja: 'Japanese',
  zh: 'Chinese'
}

const LOCALE_TAGS: Record<Language, string> = {
  en: 'en-US',
  it: 'it-IT',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  pt: 'pt-BR',
  nl: 'nl-NL',
  pl: 'pl-PL',
  ru: 'ru-RU',
  ja: 'ja-JP',
  zh: 'zh-CN'
}

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGE_CODES as readonly string[]).includes(value)
}

export function normalizeLanguage(value: unknown): Language {
  return isLanguage(value) ? value : 'en'
}

export function localeFor(language: Language): string {
  return LOCALE_TAGS[language] ?? 'en-US'
}

const EN = en as Record<string, string>

const CATALOG: Partial<Record<Language, Record<string, string>>> = {
  es: es as Record<string, string>,
  fr: fr as Record<string, string>,
  de: de as Record<string, string>,
  pt: pt as Record<string, string>,
  nl: nl as Record<string, string>,
  pl: pl as Record<string, string>,
  ru: ru as Record<string, string>,
  ja: ja as Record<string, string>,
  zh: zh as Record<string, string>
}

/**
 * Translates a UI string. Source strings are Italian, which is also the
 * Italian translation; every other language is a map keyed by that source.
 * A missing entry falls back to English, then to the source, never to empty.
 */
export function translate(language: Language, text: string, vars?: unknown[]): string {
  let template: string
  if (language === 'it') template = text
  else if (language === 'en') template = EN[text] ?? text
  else template = CATALOG[language]?.[text] ?? EN[text] ?? text
  if (!vars || vars.length === 0) return template
  return template.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = vars[Number(index)]
    return value === undefined ? match : String(value)
  })
}
