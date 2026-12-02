/**
 * What the system shows while a turn runs, without looking at the window.
 *
 * macOS: the Dock badge carries the number of running workers.
 * Windows: the taskbar progress is indeterminate while a turn is in flight.
 * Both are derived from the same events, so the two platforms cannot drift.
 */
export interface PresenceWindow {
  isDestroyed(): boolean
  setProgressBar(value: number): void
}

export interface PresenceDock {
  setBadge(text: string): void
}

export interface PresenceSink {
  busy(busy: boolean): void
  workers(count: number): void
}

/** A sink bound to the real surfaces; tests pass their own fakes. */
export function presenceSink(options: {
  platform: NodeJS.Platform
  window: () => PresenceWindow | null
  dock?: PresenceDock
}): PresenceSink {
  return {
    busy(busy) {
      if (options.platform !== 'win32') return
      const window = options.window()
      if (!window || window.isDestroyed()) return
      // 2 is Electron's "indeterminate": a turn has no percentage to show.
      window.setProgressBar(busy ? 2 : -1)
    },
    workers(count) {
      if (options.platform !== 'darwin' || !options.dock) return
      options.dock.setBadge(count > 0 ? String(count) : '')
    }
  }
}

/** A worker event, as the turn emits it. */
interface WorkerEvent {
  type: string
  agentId?: string
}

/**
 * Tracks turns and their workers, and pushes only the changes.
 *
 * A turn that ends while a worker was still open must not leave a badge on the
 * Dock: ending the turn forgets that turn's workers too.
 */
export class TurnPresence {
  private readonly turns = new Set<string>()
  private readonly workers = new Set<string>()
  private lastBusy = false
  private lastWorkers = 0

  constructor(private readonly sink: PresenceSink) {}

  get busy(): boolean {
    return this.turns.size > 0 || this.workers.size > 0
  }

  get workerCount(): number {
    return this.workers.size
  }

  startTurn(requestId: string): void {
    this.turns.add(requestId)
    this.sync()
  }

  endTurn(requestId: string): void {
    this.turns.delete(requestId)
    for (const key of [...this.workers]) {
      if (key.startsWith(`${requestId}\u0000`)) this.workers.delete(key)
    }
    this.sync()
  }

  /** Only worker start/end move the badge; the rest of the stream is noise here. */
  event(requestId: string, event: WorkerEvent): void {
    if (!event.agentId) return
    const key = `${requestId}\u0000${event.agentId}`
    if (event.type === 'subagent-start') this.workers.add(key)
    else if (event.type === 'subagent-end') this.workers.delete(key)
    else return
    this.sync()
  }

  private sync(): void {
    if (this.workerCount !== this.lastWorkers) {
      this.lastWorkers = this.workerCount
      this.sink.workers(this.lastWorkers)
    }
    if (this.busy !== this.lastBusy) {
      this.lastBusy = this.busy
      this.sink.busy(this.lastBusy)
    }
  }
}
