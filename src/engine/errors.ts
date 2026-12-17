import { tr } from './i18n'
/**
 * Network errors from `fetch` are useless as-is ("fetch failed"), and the same
 * happens on every OS with different wording. This turns them into something a
 * user (or a log) can act on.
 */
export function describeNetworkError(error: unknown): string {
  const cause = (error as { cause?: { code?: string; message?: string } } | undefined)?.cause
  const code = cause?.code

  if (code === 'ECONNREFUSED') return tr("connessione rifiutata (router non in esecuzione)")
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return tr("host non risolvibile (DNS)")
  if (code === 'ECONNRESET') return tr("connessione interrotta dal provider")
  if (code === 'ETIMEDOUT') return tr("timeout di connessione")
  if (error instanceof Error && error.name === 'TimeoutError') return tr("timeout di connessione")
  if (error instanceof Error && /fetch failed/i.test(error.message)) {
    return cause?.message ? tr("fetch fallita ({0})", [cause.message]) : tr("fetch fallita")
  }

  return error instanceof Error ? error.message : String(error)
}
