import type { HostMessage } from '../shared/host'

/** The phone server's addresses: where its map is, and which requests carry the token. */

/** A `map` message as the phone server sends it: the cab's, with the map folder's address on the server. */
type PhoneMapMessage = Extract<HostMessage, { type: 'map' }> & { url?: string | null }

/** The map's address for a `map` message from the server at `origin` (`null`: no map built). */
export function mapBaseOf(message: PhoneMapMessage, origin: string): string | null {
  if (!message.folder || typeof message.url !== 'string' || message.url === '') return null
  return new URL(message.url, origin).href.replace(/\/+$/, '')
}

/** The headers a request for `url` needs: the token, for the server's own map files only. */
export function headersFor(url: string, origin: string, token: string | null): Record<string, string> | undefined {
  if (!token) return undefined
  let parsed: URL
  try {
    parsed = new URL(url, origin)
  } catch {
    return undefined
  }
  return parsed.origin === origin && parsed.pathname.startsWith('/maps/')
    ? { Authorization: `Bearer ${token}` }
    : undefined
}
