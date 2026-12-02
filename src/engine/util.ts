/**
 * Small primitives shared by the engine modules.
 *
 * They were copied into every file that needed them (three `asRecord`, four
 * `sleep`/`delay`, two `oneLine`), which is how the copies drift: one of them
 * grew a default argument the others did not have. Nothing here knows about a
 * domain, the disk or the network.
 */
import type { TokenUsage } from './types'

/** A JSON value as a record, when it is one. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
}

/** Flattens whitespace onto one line, truncating with an ellipsis. */
export function oneLine(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/** A pause, for retry backoff and CLI probes. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Token counts as the engine reports them, from whatever shape a provider sent. */
export function toUsage(usage: {
  inputTokens?: number | undefined
  outputTokens?: number | undefined
  totalTokens?: number | undefined
}): TokenUsage {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens
  }
}
