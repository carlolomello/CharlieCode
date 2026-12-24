// Caches only the app shell. API responses, WebSocket traffic, chats and
// diffs are never stored here: the phone keeps no copy of the source code.
const CACHE = 'charliecode-shell-v1'
const SHELL = ['/app/', '/app/index.html', '/app/manifest.webmanifest', '/app/icon-192.png', '/app/icon-512.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws') return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && url.pathname.startsWith('/app/')) {
            const copy = response.clone()
            void caches.open(CACHE).then((cache) => cache.put('/app/index.html', copy))
          }
          return response
        })
        .catch(() => caches.match('/app/index.html').then((cached) => cached ?? Response.error()))
    )
    return
  }

  if (url.pathname.startsWith('/app/assets/') || url.pathname.startsWith('/app/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ??
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone()
              void caches.open(CACHE).then((cache) => cache.put(request, copy))
            }
            return response
          })
      )
    )
  }
})

// Payload-less push: the relay wakes the phone up, the text is fixed and local.
// Nothing from the chat, the code or the diff ever travels in the notification.
self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('CharlieCode', {
      body: 'C’è qualcosa da controllare nella PWA.',
      icon: '/app/icon-192.png',
      badge: '/app/icon-192.png',
      tag: 'charliecode-remote',
      renotify: true
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (client.url.includes('/app/') && 'focus' in client) return client.focus()
      }
      return self.clients.openWindow('/app/')
    })
  )
})
