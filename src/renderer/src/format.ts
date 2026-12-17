import { getLanguage, t } from './i18n'
import { localeFor } from '../../shared/i18n'
/** Small display helpers shared by the sidebar and the header. */

/** Last path segment, for a project name. */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

/** File size for an attachment chip: 823 B, 12 KB, 1.4 MB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return t("{0} B", [bytes])
  if (bytes < 1024 * 1024) return t("{0} KB", [Math.round(bytes / 1024)])
  return t("{0} MB", [(bytes / (1024 * 1024)).toFixed(1)])
}

/** Token count for a badge: 8234 → "8.2k", 128000 → "128k", no trailing .0. */
export function formatTokens(value: number): string {
  if (value < 1000) return String(value)
  const thousands = value / 1000
  return `${Number.isInteger(thousands) ? thousands : thousands.toFixed(1)}k`
}

/** Compact "how long ago", in the selected language. */
export function relativeTime(iso: string): string {
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return ''
  const diff = Date.now() - then
  const minutes = Math.round(diff / 60_000)
  if (minutes < 1) return t("ora")
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 30) return t("{0}g", [days])
  return new Date(iso).toLocaleDateString(localeFor(getLanguage()), { day: '2-digit', month: 'short' })
}
