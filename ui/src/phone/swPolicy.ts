/**
 * What the phone's service worker (sw.ts) does with each request, as pure functions (the worker itself only
 * does the fetching and the cache). The worker exists so the page opens at once from the phone's home screen, with
 * the map's tiles already seen, when the PC is slow to answer or not on yet; it is only ever registered on a secure
 * origin (serviceWorker.ts), so over plain http on the home network it is inert.
 */

/** What to do with a request. */
export type Strategy =
  /** Not the worker's: the browser does it as if there were no worker. */
  | 'pass'
  /** The page itself: the network, but the cache's copy if it doesn't answer in [`NETWORK_FIRST_MS`]. */
  | 'network-first'
  /** The build's own files (`/assets/`, named by their content): the cache, else the network. */
  | 'shell'
  /** A map's tiles (a folder never changes once written): the cache, else the network. */
  | 'map'

export const SHELL_CACHE = 'cabdeck-shell-1'
export const MAP_CACHE = 'cabdeck-maps-1'
/** How many of each the caches keep, oldest out first. */
export const SHELL_LIMIT = 80
export const MAP_LIMIT = 1500
/** How long the page's network answer is waited for before the cached one is used. */
export const NETWORK_FIRST_MS = 4000

/** A map's tile (`/maps/<folder>/tiles-<time>/...`), mirroring the host's `cache_control` (phone.rs): the folders
 * it calls immutable. The map's other files (`map.json`, the manifest) change and are the network's alone. */
const MAP_TILE = /^\/maps\/[^/]+\/tiles-[^/]+\/./

/**
 * How to answer `url` asked with `method`, in navigation `mode`. `origin` is the worker's own. The server's own
 * routes (`/events`, `/pair`, `/test`, `/route`) and anything but a GET are never touched: the stream, the pairing and
 * the route change must reach the PC as they are.
 */
export function strategyFor(url: URL, method: string, mode: string, origin: string = url.origin): Strategy {
  if (method !== 'GET' || url.origin !== origin) return 'pass'
  const path = url.pathname
  if (mode === 'navigate' && (path === '/' || path === '/phone.html')) return 'network-first'
  if (path.startsWith('/assets/')) return 'shell'
  if (MAP_TILE.test(path)) return 'map'
  return 'pass'
}

/** The address a tile is kept under: without the pairing token, which changes with each pairing (the tile does not). */
export function mapKey(url: URL): string {
  return url.origin + url.pathname
}

/** Whether a response is worth keeping: a whole answer from this origin (not a range, an error or an opaque one). */
export function cacheable(response: { status: number; type: string }): boolean {
  return response.status === 200 && response.type === 'basic'
}

/** How many of the oldest entries to drop from a cache of `count` kept to `limit`. */
export function overflow(count: number, limit: number): number {
  return Math.max(0, count - limit)
}
