/**
 * Install helpers for the remote PWA.
 *
 * Everything runs in the browser: the link is built from the current page and
 * never sent anywhere. Chrome and Edge offer a native prompt; Safari and
 * Firefox need the short manual guide.
 */

export type InstallMode = 'direct' | 'guide' | 'ios'

export interface NavigatorLike {
  userAgent?: string
  standalone?: boolean
  maxTouchPoints?: number
}

const DISMISS_KEY = 'charliecode.install.banner'

export function isStandalone(
  scope: { matchMedia?: (query: string) => { matches: boolean } } | undefined
): boolean {
  try {
    return scope?.matchMedia?.('(display-mode: standalone)')?.matches === true
  } catch {
    return false
  }
}

/** iOS Safari has no `beforeinstallprompt`: it needs the Share sheet guide. */
export function detectInstallMode(nav: NavigatorLike | undefined): InstallMode {
  const ua = nav?.userAgent ?? ''
  const ios = /iPad|iPhone|iPod/.test(ua) || (nav?.maxTouchPoints ?? 0) > 1 && /Macintosh/.test(ua)
  if (ios) return 'ios'
  if (/Edg\/|Chrome\/|OPR\//.test(ua) && !/Firefox\//.test(ua)) return 'direct'
  return 'guide'
}

export function readBannerDismissed(store: { getItem(key: string): string | null } | undefined): boolean {
  try {
    return store?.getItem(DISMISS_KEY) === '1'
  } catch {
    return true
  }
}

export function saveBannerDismissed(store: { setItem(key: string, value: string): void } | undefined): void {
  try {
    store?.setItem(DISMISS_KEY, '1')
  } catch {
    // Dismissal is a convenience, not state.
  }
}

/**
 * Public link without hash, query flags or a local address: the phone cannot
 * open `localhost` on the computer.
 */
export function installLink(href: string): { url: string; local: boolean } {
  try {
    const parsed = new URL(href)
    const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(parsed.hostname)
    return { url: `${parsed.origin}/app/`, local }
  } catch {
    return { url: '', local: false }
  }
}
