/**
 * Server-Sent Events, read off a `fetch` stream rather than an `EventSource`: an `EventSource` can't tell a 401 (the
 * token no longer taken: pair again) or a 503 (too many phones) from the Wi-Fi dropping, and can't send the token as a
 * header. The phone server's events are plain (crates/host phone.rs): `data: <one JSON message>` lines, a blank line
 * after each, and `:` comments to keep the stream open.
 */

/** Takes the stream's text as it comes (in any pieces) and calls `onData` with each event's data. */
export function sseParser(onData: (data: string) => void): (chunk: string) => void {
  let buffer = ''
  let data: string[] = []
  return (chunk) => {
    buffer += chunk
    let end = buffer.search(/\r\n|\r|\n/)
    while (end >= 0) {
      const line = buffer.slice(0, end)
      const breakLength = buffer.startsWith('\r\n', end) ? 2 : 1
      // A lone `\r` at the very end may be the first half of `\r\n`: wait for what follows.
      if (buffer[end] === '\r' && end + 1 === buffer.length) break
      buffer = buffer.slice(end + breakLength)
      if (line === '') {
        if (data.length > 0) onData(data.join('\n'))
        data = []
      } else if (line.startsWith('data:')) {
        data.push(line.slice(line.startsWith('data: ') ? 6 : 5))
      }
      // Comments (`:`) and other fields (`event`, `id`, `retry`) aren't used by the phone server.
      end = buffer.search(/\r\n|\r|\n/)
    }
  }
}
