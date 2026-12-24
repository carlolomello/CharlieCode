import { describe, expect, it } from 'vitest'
import {
  cleanSpeechText,
  detectSpeechOutput,
  getSystemVoices,
  readVoiceEnabled,
  readVoicePreference,
  resolveVoice,
  saveVoiceEnabled,
  saveVoicePreference,
  sortVoices,
  speakAnnouncement,
  speakText,
  type SpeechSynthesisLike,
  type StorageLike,
  type UtteranceLike,
  type VoiceInfo
} from './voice'

function memoryStore(initial: Record<string, string> = {}): StorageLike {
  const values = new Map(Object.entries(initial))
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    }
  }
}

class FakeUtterance implements UtteranceLike {
  text = ''
  lang = ''
  voice?: unknown
  rate = 1
  pitch = 1
  volume = 1
}

function fakeSpeech(rawVoices: unknown[] = defaultVoices()): {
  scope: Record<string, unknown>
  spoken: FakeUtterance[]
  cancelled: () => number
} {
  const spoken: FakeUtterance[] = []
  let cancelCount = 0
  const synth: SpeechSynthesisLike = {
    getVoices: () => rawVoices,
    speak: (utterance) => {
      spoken.push(utterance as FakeUtterance)
    },
    cancel: () => {
      cancelCount += 1
    }
  }
  return {
    scope: { speechSynthesis: synth, SpeechSynthesisUtterance: FakeUtterance },
    spoken,
    cancelled: () => cancelCount
  }
}

function defaultVoices(): unknown[] {
  return [
    { voiceURI: 'it-voice', name: 'Alice', lang: 'it-IT', localService: true },
    { voiceURI: 'en-voice', name: 'Samantha', lang: 'en-US', localService: true },
    { voiceURI: 'es-voice', name: 'Mónica', lang: 'es-ES', localService: true }
  ]
}

const voice = (name: string, lang: string): VoiceInfo => ({ uri: name, name, lang })

describe('voice', () => {
  it('detects whether the engine offers speech output', () => {
    expect(detectSpeechOutput({})).toBeNull()
    const { scope } = fakeSpeech()
    expect(detectSpeechOutput(scope)).not.toBeNull()
  })

  it('sorts voices with the interface language first, then by name', () => {
    const sorted = sortVoices(
      [voice('Mónica', 'es-ES'), voice('Samantha', 'en-US'), voice('Alice', 'it-IT')],
      'it'
    )
    expect(sorted.map((entry) => entry.name)).toEqual(['Alice', 'Mónica', 'Samantha'])
  })

  it('keeps a stored voice when it exists and falls back otherwise', () => {
    const voices = [voice('Alice', 'it-IT'), voice('Samantha', 'en-US')]
    expect(resolveVoice(voices, 'Samantha')?.name).toBe('Samantha')
    expect(resolveVoice(voices, 'missing')?.name).toBe('Alice')
  })

  it('cleans text and clamps its length', () => {
    const cleaned = cleanSpeechText('  Fatto.\n\u0000  Charlie   ha finito.  ', 12)
    expect(cleaned).toBe('Fatto. Char…')
  })

  it('reads the list of system voices', () => {
    const { scope } = fakeSpeech()
    expect(getSystemVoices('en', scope).map((entry) => entry.name)).toEqual([
      'Samantha',
      'Alice',
      'Mónica'
    ])
  })

  it('speaks with the chosen voice and cancels the previous utterance', () => {
    const { scope, spoken, cancelled } = fakeSpeech()
    const ok = speakText('Fatto.', { voiceURI: 'it-voice', scope, store: memoryStore() })
    expect(ok).toBe(true)
    expect(spoken).toHaveLength(1)
    expect(spoken[0]?.text).toBe('Fatto.')
    expect(spoken[0]?.voice).toEqual(defaultVoices()[0])
    expect(cancelled()).toBeGreaterThan(0)
    expect(speakText('   ', { scope })).toBe(false)
  })

  it('stays silent until the user enables announcements', () => {
    const store = memoryStore()
    const { scope, spoken } = fakeSpeech()
    expect(readVoiceEnabled(store)).toBe(false)
    expect(speakAnnouncement('Fatto.', { scope, store })).toBe(false)
    expect(spoken).toHaveLength(0)

    saveVoiceEnabled(true, store)
    expect(readVoiceEnabled(store)).toBe(true)
    expect(speakAnnouncement('Fatto.', { scope, store })).toBe(true)
    expect(spoken).toHaveLength(1)
  })

  it('remembers the voice preference and uses it for announcements', () => {
    const store = memoryStore()
    saveVoiceEnabled(true, store)
    saveVoicePreference('en-voice', store)
    expect(readVoicePreference(store)).toBe('en-voice')
    const { scope, spoken } = fakeSpeech()
    expect(speakAnnouncement('Fatto.', { scope, store })).toBe(true)
    expect(spoken[0]?.voice).toEqual(defaultVoices()[1])
    // A forced preview speaks even with the switch off.
    const off = memoryStore()
    const preview = fakeSpeech()
    expect(speakAnnouncement('Prova', { force: true, scope: preview.scope, store: off })).toBe(true)
    expect(preview.spoken).toHaveLength(1)
  })
})
