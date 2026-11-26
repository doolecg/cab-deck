/**
 * How the map's own files are asked for: every fetch of a map file (its manifest, tiles, places, buildings, raised
 * roads, countries) and every request MapLibre makes (liveMap.ts `transformRequest`) goes through here.
 *
 * The cab page asks plainly (`https://haulnav.maps/` needs nothing more). The phone page (src/phone) asks the PC's
 * phone server, which wants the phone's token on each request under `/maps/`: it sets the headers to send with
 * [`setMapRequestHeaders`]. Nothing set, these are `fetch` itself.
 */

/** The headers to send with a request for `url` (`undefined`: none). */
export type MapRequestHeaders = (url: string) => Record<string, string> | undefined

let headersFor: MapRequestHeaders | null = null

/** Sets (or with `null`, clears) the headers sent with every request for the map's files. */
export function setMapRequestHeaders(headers: MapRequestHeaders | null): void {
  headersFor = headers
}

/** The headers to send with a request for `url`, `undefined` for none. */
export function mapRequestHeaders(url: string): Record<string, string> | undefined {
  return headersFor?.(url)
}

/** `fetch(url, init)`, with the headers set for the map's files added. */
export function mapFetch(url: string, init?: RequestInit): Promise<Response> {
  const headers = mapRequestHeaders(url)
  if (!headers) return init ? fetch(url, init) : fetch(url)
  const merged = new Headers(init?.headers)
  for (const [name, value] of Object.entries(headers)) merged.set(name, value)
  return fetch(url, { ...init, headers: merged })
}

/** MapLibre's `transformRequest`: the request for `url` with the headers set added (`undefined`: as it is). */
export function transformMapRequest(url: string): { url: string; headers: Record<string, string> } | undefined {
  const headers = mapRequestHeaders(url)
  return headers ? { url, headers } : undefined
}
