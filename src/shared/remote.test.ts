import { describe, expect, it } from 'vitest'
import {
  allowedForRole,
  isRemoteChatStart,
  parseRelayMessage,
  REMOTE_PROTOCOL_VERSION,
  serializeRelayMessage,
  type RelayMessage
} from './remote'

describe('remote protocol', () => {
  it('round-trips a valid message', () => {
    const message: RelayMessage = { v: REMOTE_PROTOCOL_VERSION, type: 'sessions.list' }
    expect(parseRelayMessage(serializeRelayMessage(message))).toEqual(message)
  })

  it('rejects unknown versions, malformed JSON and oversized frames', () => {
    expect(parseRelayMessage('{')).toBeUndefined()
    expect(parseRelayMessage(JSON.stringify({ v: 2, type: 'sessions.list' }))).toBeUndefined()
    expect(parseRelayMessage('x'.repeat(20), 10)).toBeUndefined()
  })

  it('keeps desktop-only and phone-only messages separate', () => {
    expect(allowedForRole('desktop', 'chat.event')).toBe(true)
    expect(allowedForRole('mobile', 'chat.event')).toBe(false)
    expect(allowedForRole('mobile', 'chat.start')).toBe(true)
    expect(allowedForRole('desktop', 'chat.start')).toBe(false)
    expect(allowedForRole('mobile', 'permission.decision')).toBe(true)
    expect(allowedForRole('desktop', 'permission.decision')).toBe(false)
  })

  it('validates a remote chat request', () => {
    expect(
      isRemoteChatStart({
        requestId: 'r1',
        userMessageId: 'u1',
        assistantMessageId: 'a1',
        text: 'ciao'
      })
    ).toBe(true)
    expect(isRemoteChatStart({ requestId: 'r1', text: 'ciao' })).toBe(false)
  })
})
