import {
  cacheable,
  MAP_CACHE,
  MAP_LIMIT,
  mapKey,
  NETWORK_FIRST_MS,
  overflow,
  SHELL_CACHE,
  SHELL_LIMIT,
  strategyFor,
} from './swPolicy'

/**
 * The phone's service worker (built as its own entry, `/sw.js`: vite.config.ts): the page and its files, and the
 * map's tiles, are kept on the phone, so the page opens from the home screen without waiting for the PC. What to
 * keep and when is swPolicy.ts's (and tested there); this only does it. It imports nothing else, so it is one file
 * whose hashed neighbours can't go missing (phoneBudget.ts checks), and has no types of the worker's own scope (the
 * UI's `tsc` has the page's `lib`, not `webworker`'s): the few it uses are below.
 *
 * Updates: a new worker takes over at once (`skipWaiting`, `claim`) and drops caches of other names, so a changed
 * cache layout is a new name in swPolicy.ts. The page is the network's first, so a new build is seen on the next open.
 */

interface WorkerCache {
  match(request: Request | string): Promise<Response | undefined>
  put(request: Request | string, response: Response): Promise<void>
  keys(): Promise<readonly Request[]>
  delete(request: Request | string): Promise<boolean>
}
interface WorkerEvent {
  waitUntil(promise: Promise<unknown>): void
}
interface FetchEvent extends WorkerEvent {
  request: Request
  respondWith(response: Promise<Response>): void
}
interface SwScope {
  location: { origin: string }
  caches: {
    open(name: string): Promise<WorkerCache>
    keys(): Promise<string[]>
    delete(name: string): Promise<boolean>
  }
  clients: { claim(): Promise<void> }
  skipWaiting(): Promise<void>
  addEventListener(type: 'install' | 'activate', listener: (event: WorkerEvent) => void): void
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void
}

const sw = self as unknown as SwScope

sw.addEventListener('install', (event) => {
  event.waitUntil(sw.skipWaiting())
})

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, MAP_CACHE])
      for (const name of await sw.caches.keys()) if (!keep.has(name)) await sw.caches.delete(name)
      await sw.clients.claim()
    })(),
  )
})

/** Keeps `response` under `key` (a copy: the page gets the original), then the oldest past `limit` go. */
async function keep(cacheName: string, key: Request | string, response: Response, limit: number): Promise<void> {
  const cache = await sw.caches.open(cacheName)
  await cache.put(key, response)
  const keys = await cache.keys()
  for (const old of keys.slice(0, overflow(keys.length, limit))) await cache.delete(old)
}

/** The cache's copy, else the network's (kept if it is a whole answer). */
async function cacheFirst(
  event: FetchEvent,
  cacheName: string,
  key: Request | string,
  limit: number,
): Promise<Response> {
  const cache = await sw.caches.open(cacheName)
  const kept = await cache.match(key)
  if (kept) return kept
  const response = await fetch(event.request)
  if (cacheable(response)) event.waitUntil(keep(cacheName, key, response.clone(), limit))
  return response
}

/** The network's answer unless it takes over [`NETWORK_FIRST_MS`] or fails, then the cache's (the last good one). */
async function networkFirst(event: FetchEvent): Promise<Response> {
  const key = new URL(event.request.url).pathname === '/' ? '/' : '/phone.html'
  const cache = await sw.caches.open(SHELL_CACHE)
  const network = fetch(event.request).then((response) => {
    if (cacheable(response)) event.waitUntil(keep(SHELL_CACHE, key, response.clone(), SHELL_LIMIT))
    return response
  })
  network.catch(() => undefined) // Not an unhandled rejection if the cached page was used and the network failed after.
  const late = new Promise<Response | undefined>((resolve) =>
    setTimeout(() => resolve(cache.match(key)), NETWORK_FIRST_MS),
  )
  try {
    return (await Promise.race([network, late])) ?? network
  } catch {
    return (await cache.match(key)) ?? network
  }
}

sw.addEventListener('fetch', (event) => {
  const { request } = event
  // A range (the keep-awake video's) is of the file's own bytes: the cache's whole answer would not do for it.
  if (request.headers.has('range')) return
  const url = new URL(request.url)
  switch (strategyFor(url, request.method, request.mode, sw.location.origin)) {
    case 'network-first':
      event.respondWith(networkFirst(event))
      break
    case 'shell':
      event.respondWith(cacheFirst(event, SHELL_CACHE, request.url, SHELL_LIMIT))
      break
    case 'map':
      event.respondWith(cacheFirst(event, MAP_CACHE, mapKey(url), MAP_LIMIT))
      break
    default:
      break
  }
})
