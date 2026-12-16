import { normalizeLanguage, translate, type Language } from '../shared/i18n'

/**
 * Language of the engine's human-readable output (prompts, errors, summaries).
 *
 * The main process sets it from the config before a turn; the headless CLI and
 * tests start from English and may switch it explicitly. It is intentionally
 * resettable and has no effect on model keys, paths or stored data.
 */
let current: Language = 'en'

export function setEngineLanguage(language: unknown): void {
  current = normalizeLanguage(language)
}

export function getEngineLanguage(): Language {
  return current
}

export function tr(text: string, vars?: unknown[]): string {
  return translate(current, text, vars)
}
