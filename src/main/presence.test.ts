import { describe, expect, it, vi } from 'vitest'
import { presenceSink, TurnPresence } from './presence'

function windows() {
  const progress = vi.fn()
  const window = { isDestroyed: () => false, setProgressBar: progress }
  const sink = presenceSink({ platform: 'win32', window: () => window })
  return { tracker: new TurnPresence(sink), progress }
}

function mac() {
  const badge = vi.fn()
  const sink = presenceSink({
    platform: 'darwin',
    window: () => null,
    dock: { setBadge: badge }
  })
  return { tracker: new TurnPresence(sink), badge }
}

describe('TurnPresence su Windows', () => {
  it('accende la barra di avanzamento a turno iniziato e la spegne alla fine', () => {
    const { tracker, progress } = windows()
    tracker.startTurn('turn-1')
    expect(progress).toHaveBeenLastCalledWith(2)
    tracker.endTurn('turn-1')
    expect(progress).toHaveBeenLastCalledWith(-1)
  })

  it('due turni insieme spengono la barra solo quando finiscono entrambi', () => {
    const { tracker, progress } = windows()
    tracker.startTurn('turn-1')
    tracker.startTurn('turn-2')
    tracker.endTurn('turn-1')
    expect(progress).toHaveBeenLastCalledWith(2)
    tracker.endTurn('turn-2')
    expect(progress).toHaveBeenLastCalledWith(-1)
  })

  it('un worker che finisce non spegne il turno', () => {
    const { tracker, progress } = windows()
    tracker.startTurn('turn-1')
    tracker.event('turn-1', { type: 'subagent-start', agentId: 'a' })
    tracker.event('turn-1', { type: 'subagent-end', agentId: 'a' })
    expect(progress).toHaveBeenLastCalledWith(2)
  })
})

describe('TurnPresence su macOS', () => {
  it('il badge segue il numero di worker, non i turni', () => {
    const { tracker, badge } = mac()
    tracker.startTurn('turn-1')
    expect(badge).not.toHaveBeenCalled()

    tracker.event('turn-1', { type: 'subagent-start', agentId: 'a' })
    tracker.event('turn-1', { type: 'subagent-start', agentId: 'b' })
    expect(badge).toHaveBeenLastCalledWith('2')

    tracker.event('turn-1', { type: 'subagent-end', agentId: 'a' })
    expect(badge).toHaveBeenLastCalledWith('1')

    tracker.event('turn-1', { type: 'subagent-end', agentId: 'b' })
    expect(badge).toHaveBeenLastCalledWith('')
  })

  it('chiudere il turno azzera i worker rimasti aperti', () => {
    const { tracker, badge } = mac()
    tracker.startTurn('turn-1')
    tracker.event('turn-1', { type: 'subagent-start', agentId: 'a' })
    tracker.endTurn('turn-1')
    expect(badge).toHaveBeenLastCalledWith('')
    expect(tracker.workerCount).toBe(0)
    expect(tracker.busy).toBe(false)
  })

  it('un evento senza agentId, o che non riguarda i worker, non tocca il badge', () => {
    const { tracker, badge } = mac()
    tracker.startTurn('turn-1')
    tracker.event('turn-1', { type: 'text' })
    tracker.event('turn-1', { type: 'subagent-start' })
    tracker.event('turn-1', { type: 'tool-call', agentId: 'a' })
    expect(badge).not.toHaveBeenCalled()
  })
})

describe('presenceSink', () => {
  it('su Linux non fa nulla, senza errori', () => {
    const progress = vi.fn()
    const badge = vi.fn()
    const sink = presenceSink({
      platform: 'linux',
      window: () => ({ isDestroyed: () => false, setProgressBar: progress }),
      dock: { setBadge: badge }
    })
    sink.busy(true)
    sink.workers(3)
    expect(progress).not.toHaveBeenCalled()
    expect(badge).not.toHaveBeenCalled()
  })

  it('non tocca una finestra già distrutta', () => {
    const progress = vi.fn()
    const sink = presenceSink({
      platform: 'win32',
      window: () => ({ isDestroyed: () => true, setProgressBar: progress })
    })
    sink.busy(true)
    expect(progress).not.toHaveBeenCalled()
  })
})
