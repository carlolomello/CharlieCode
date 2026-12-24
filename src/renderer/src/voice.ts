import type { Language } from '../../shared/i18n'
import { localeFor } from '../../shared/i18n'
import { getLanguage, t } from './i18n'

/**
 * Spoken announcements for a turn (Web Speech API).
 *
 * The browser engine already ships the system voices: no key, no network and
 * no audio saved. This is why the feature fits the app's local-first promise
 * instead of an external text-to-speech service.
 */

export interface VoiceInfo {
  uri: string
  name: string
  lang: string
  isDefault?: boolean
  local?: boolean
}

export interface UtteranceLike {
  text: string
  lang: string
  voice?: unknown
  rate: number
  pitch: number
  volume: number
}

export type UtteranceCtor = new () => UtteranceLike

export interface SpeechSynthesisLike {
  getVoices(): unknown[]
  speak(utterance: UtteranceLike): void
  cancel(): void
  addEventListener?: (type: string, listener: () => void) => void
  removeEventListener?: (type: string, listener: () => void) => void
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

interface SpeechScope {
  speechSynthesis?: SpeechSynthesisLike
  SpeechSynthesisUtterance?: UtteranceCtor
  localStorage?: StorageLike
}

export interface SpeechOutput {
  synth: SpeechSynthesisLike
  Utterance: UtteranceCtor
}

const ENABLED_KEY = 'charliecode.voice.enabled'
const VOICE_KEY = 'charliecode.voice.uri'
const MAX_SPEECH_LENGTH = 300

function scopeOf(scope: unknown): SpeechScope {
  return scope && typeof scope === 'object' ? (scope as SpeechScope) : {}
}

function defaultScope(): SpeechScope | null {
  return typeof window === 'undefined' ? null : (window as unknown as SpeechScope)
}

export function detectSpeechOutput(scope: unknown = defaultScope()): SpeechOutput | null {
  const s = scopeOf(scope)
  if (
    !s.speechSynthesis ||
    typeof s.speechSynthesis.speak !== 'function' ||
    typeof s.speechSynthesis.cancel !== 'function'
  ) {
    return null
  }
  if (typeof s.SpeechSynthesisUtterance !== 'function') return null
  return { synth: s.speechSynthesis, Utterance: s.SpeechSynthesisUtterance }
}

export function isSpeechSupported(scope: unknown = defaultScope()): boolean {
  return detectSpeechOutput(scope) !== null
}

export function toVoiceInfo(raw: unknown): VoiceInfo | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as {
    voiceURI?: unknown
    name?: unknown
    lang?: unknown
    default?: unknown
    localService?: unknown
  }
  if (typeof v.name !== 'string' || !v.name.trim()) return null
  return {
    uri: typeof v.voiceURI === 'string' && v.voiceURI.trim() ? v.voiceURI.trim() : v.name.trim(),
    name: v.name.trim(),
    lang: typeof v.lang === 'string' ? v.lang.trim() : '',
    isDefault: v.default === true,
    local: v.localService === true
  }
}

export function voiceKey(voice: VoiceInfo): string {
  return voice.uri || voice.name
}

/**
 * The interface language comes first so the user recognises the voices; the
 * rest follow in alphabetical order, which keeps the picker stable.
 */
export function sortVoices(voices: VoiceInfo[], language: Language): VoiceInfo[] {
  const base = localeFor(language).toLowerCase().split('-')[0] ?? 'en'
  const rank = (voice: VoiceInfo): number =>
    voice.lang.toLowerCase().split(/[-_]/)[0] === base ? 0 : 1
  return [...voices].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.uri.localeCompare(b.uri)
  )
}

function rawVoices(synth: SpeechSynthesisLike): { info: VoiceInfo; raw: unknown }[] {
  const output: { info: VoiceInfo; raw: unknown }[] = []
  try {
    for (const raw of synth.getVoices()) {
      const info = toVoiceInfo(raw)
      if (info) output.push({ info, raw })
    }
  } catch {
    // Some engines reject getVoices before the list is ready.
  }
  return output
}

export function getSystemVoices(
  language: Language = getLanguage(),
  scope: unknown = defaultScope()
): VoiceInfo[] {
  const output = detectSpeechOutput(scope)
  if (!output) return []
  return sortVoices(
    rawVoices(output.synth).map((entry) => entry.info),
    language
  )
}

export function cleanSpeechText(text: unknown, maxLength = MAX_SPEECH_LENGTH): string {
  const clean = String(text ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return clean.length > maxLength ? `${clean.slice(0, maxLength - 1).trimEnd()}…` : clean
}

function storageOf(scope: unknown, store?: StorageLike): StorageLike | null {
  try {
    return store ?? scopeOf(scope).localStorage ?? null
  } catch {
    return null
  }
}

const cleanPreference = (value: unknown): string =>
  typeof value === 'string' && value.length <= 300 && !/[\u0000-\u001f\u007f-\u009f]/.test(value)
    ? value
    : ''

/** Off by default: an app that starts talking on its own is a surprise. */
export function readVoiceEnabled(store?: StorageLike): boolean {
  try {
    return storageOf(defaultScope(), store)?.getItem(ENABLED_KEY) === '1'
  } catch {
    return false
  }
}

export function saveVoiceEnabled(enabled: boolean, store?: StorageLike): void {
  try {
    storageOf(defaultScope(), store)?.setItem(ENABLED_KEY, enabled ? '1' : '0')
  } catch {
    // The preference is optional.
  }
}

export function readVoicePreference(store?: StorageLike): string {
  try {
    return cleanPreference(storageOf(defaultScope(), store)?.getItem(VOICE_KEY))
  } catch {
    return ''
  }
}

export function saveVoicePreference(voiceURI: string, store?: StorageLike): void {
  try {
    storageOf(defaultScope(), store)?.setItem(VOICE_KEY, cleanPreference(voiceURI))
  } catch {
    // The preference is optional.
  }
}

/** A stored voice that disappeared falls back to the first sorted voice. */
export function resolveVoice(voices: VoiceInfo[], preferred: string): VoiceInfo | undefined {
  const want = preferred.trim()
  if (want) {
    const found = voices.find((voice) => voice.uri === want || voice.name === want)
    if (found) return found
  }
  return voices[0]
}

export function speakText(
  text: string,
  options: {
    voiceURI?: string
    lang?: string
    rate?: number
    pitch?: number
    scope?: unknown
    store?: StorageLike
  } = {}
): boolean {
  const clean = cleanSpeechText(text)
  if (!clean) return false
  const scope = options.scope ?? defaultScope()
  const output = detectSpeechOutput(scope)
  if (!output) return false
  try {
    const pairs = rawVoices(output.synth)
    const sorted = sortVoices(
      pairs.map((entry) => entry.info),
      getLanguage()
    )
    const chosen = resolveVoice(sorted, options.voiceURI ?? '')
    const raw = pairs.find((entry) => entry.info.uri === chosen?.uri)?.raw ?? null
    output.synth.cancel()
    const utterance = new output.Utterance()
    utterance.text = clean
    utterance.lang = chosen?.lang || options.lang || localeFor(getLanguage())
    utterance.rate = options.rate ?? 0.98
    utterance.pitch = options.pitch ?? 1
    utterance.volume = 1
    if (raw) utterance.voice = raw
    output.synth.speak(utterance)
    return true
  } catch {
    return false
  }
}

/** One announcement for the app: respects the user's switch and voice choice. */
export function speakAnnouncement(
  text: string,
  options: { force?: boolean; scope?: unknown; store?: StorageLike } = {}
): boolean {
  if (!options.force && !readVoiceEnabled(options.store)) return false
  return speakText(text, {
    ...(readVoicePreference(options.store) ? { voiceURI: readVoicePreference(options.store) } : {}),
    ...(options.scope !== undefined ? { scope: options.scope } : {}),
    ...(options.store ? { store: options.store } : {})
  })
}

export function stopSpeaking(scope: unknown = defaultScope()): void {
  try {
    detectSpeechOutput(scope)?.synth.cancel()
  } catch {
    // Nothing to stop.
  }
}

export function announceTurnStarted(): void {
  speakAnnouncement(t('Charlie si mette al lavoro.'))
}

export function announceTurnEnded(ok: boolean): void {
  speakAnnouncement(
    ok
      ? t('Fatto. Charlie ha finito il turno.')
      : t('Charlie non ha completato il turno. Controlla l’errore.')
  )
}

export function announcePermission(title: string): void {
  speakAnnouncement(t('Serve un permesso: {0}', [title]))
}
