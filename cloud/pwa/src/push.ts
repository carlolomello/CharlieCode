/**
 * Web Push for the remote PWA.
 *
 * The relay sends a wake-up without text: the phone learns that a turn ended
 * or that a permission is waiting, never the message or the diff. The endpoint
 * is the only data the server stores, encrypted at rest.
 */

export interface PushState {
  supported: boolean
  subscribed: boolean
  enabled: boolean
}

function supported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    'Notification' in window
  )
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

async function responseJson<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as T & { error?: string }
  if (!response.ok) throw new Error(data.error ?? `Errore HTTP ${response.status}`)
  return data
}

async function pushKey(): Promise<{ enabled: boolean; publicKey?: string }> {
  const response = await fetch('/api/push/key', { credentials: 'include' })
  return responseJson<{ enabled: boolean; publicKey?: string }>(response)
}

export async function getPushState(): Promise<PushState> {
  if (!supported()) return { supported: false, subscribed: false, enabled: false }
  try {
    const key = await pushKey()
    if (!key.enabled) return { supported: true, subscribed: false, enabled: false }
    const registration = await navigator.serviceWorker.ready
    const subscription = await registration.pushManager.getSubscription()
    return { supported: true, subscribed: subscription !== null, enabled: true }
  } catch {
    return { supported: true, subscribed: false, enabled: false }
  }
}

export async function enablePush(): Promise<PushState> {
  if (!supported()) throw new Error('Questo browser non supporta gli avvisi push.')
  const key = await pushKey()
  if (!key.enabled || !key.publicKey) {
    throw new Error('Gli avvisi non sono ancora attivi sul relay: mancano le chiavi push.')
  }
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Permesso notifiche negato dal browser.')
  const registration = await navigator.serviceWorker.ready
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(key.publicKey)
    }))
  await responseJson(
    await fetch('/api/push/subscribe', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subscription: subscription.toJSON() })
    })
  )
  return { supported: true, subscribed: true, enabled: true }
}

export async function disablePush(): Promise<PushState> {
  if (!supported()) return { supported: false, subscribed: false, enabled: false }
  try {
    await fetch('/api/push/unsubscribe', { method: 'POST', credentials: 'include' }).catch(
      () => undefined
    )
    const registration = await navigator.serviceWorker.ready
    const subscription = await registration.pushManager.getSubscription()
    await subscription?.unsubscribe()
  } catch {
    // The server row is gone and the browser subscription is best effort.
  }
  const key = await pushKey().catch(() => ({ enabled: false }))
  return { supported: true, subscribed: false, enabled: key.enabled }
}
