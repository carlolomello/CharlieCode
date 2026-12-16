import { normalizeLanguage, translate, type Language } from '../../shared/i18n'

/**
 * Renderer language store. Components call `t(...)` directly; App updates the
 * value from the config and reloads on a change, so module-level copy (presets,
 * option lists) is rebuilt with the new language too.
 */
let current: Language = 'en'
try {
  current = normalizeLanguage(window.localStorage.getItem('charliecode.language'))
} catch {
  // Storage can be blocked; English remains the default.
}
if (typeof document !== 'undefined') document.documentElement.lang = current

export function getLanguage(): Language {
  return current
}

export function applyLanguage(language: Language): void {
  current = normalizeLanguage(language)
  try {
    window.localStorage.setItem('charliecode.language', current)
  } catch {
    // Preference only.
  }
  if (typeof document !== 'undefined') document.documentElement.lang = current
}

export function t(text: string, vars?: unknown[]): string {
  return translate(current, text, vars)
}
