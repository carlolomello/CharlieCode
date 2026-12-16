import type { Language } from '../engine/types'
import translations from './translations.json'

export type { Language }

export const LANGUAGES: { value: Language; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'it', label: 'Italiano' }
]

export function normalizeLanguage(value: unknown): Language {
  return value === 'it' ? 'it' : 'en'
}

const EN = translations as Record<string, string>

/**
 * Translates a UI string. The source text in the components is Italian, which
 * is also the Italian translation; the English map is keyed by that source.
 * A missing entry falls back to the source, never to an empty label.
 */
export function translate(language: Language, text: string, vars?: unknown[]): string {
  const template = language === 'en' ? (EN[text] ?? text) : text
  if (!vars || vars.length === 0) return template
  return template.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = vars[Number(index)]
    return value === undefined ? match : String(value)
  })
}
