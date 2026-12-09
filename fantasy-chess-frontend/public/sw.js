const CACHE = 'flc-shell-v7'
const SHELL = ['/', '/manifest.json', '/icons/icon-192.png', '/icons/icon-512.png']

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).catch(() => undefined),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

function offlineResponse() {
  return new Response('You are offline. Reconnect and reload Fantasy League Chess.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

async function fromCache(request) {
  const cached = (await caches.match(request)) || (await caches.match('/'))
  return cached || offlineResponse()
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (request.mode !== 'navigate') return

  event.respondWith(
    fetch(request)
      .then((response) => {
        const copy = response.clone()
        caches.open(CACHE).then((cache) => cache.put('/', copy)).catch(() => undefined)
        return response
      })
      .catch(() => fromCache(request)),
  )
})

self.addEventListener('push', (event) => {
  event.waitUntil(showPush(event))
})

async function showPush(event) {
  const fallback = {
    title: 'Fantasy League Chess',
    body: 'You have a new update.',
    url: '/dashboard',
    tag: 'fantasy-league-chess',
  }
  let payload = fallback
  try {
    const note = event.notification
    const data = !note && event.data ? event.data.json() : null
    const declared = data?.notification || {}
    if (note || data) {
      payload = {
        title: note?.title || declared.title || data?.title || fallback.title,
        body: note?.body || declared.body || data?.body || fallback.body,
        url: note?.data?.url || declared.data?.url || data?.url || fallback.url,
        tag: note?.tag || declared.tag || data?.tag || fallback.tag,
      }
    }
  } catch {
    payload = fallback
  }

  const options = {
    body: String(payload.body || fallback.body),
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: payload.tag || fallback.tag,
    data: { url: payload.url || fallback.url },
  }
  try {
    await self.registration.showNotification(String(payload.title || fallback.title), options)
  } catch {
    await self.registration.showNotification(fallback.title, {
      body: fallback.body,
      tag: fallback.tag,
      data: { url: fallback.url },
    })
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data?.url || '/dashboard', self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          if ('navigate' in client) client.navigate(target)
          return client.focus()
        }
      }
      return self.clients.openWindow(target)
    }),
  )
})
