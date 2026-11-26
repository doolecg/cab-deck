#!/usr/bin/env node
/**
 * Records what the phone page would receive over a real drive, to replay it later (src/phone/replay.ts).
 *
 *   node scripts/record-phone.mjs --host http://127.0.0.1:8765 --code 123456 --out drive.json --seconds 120
 *
 * - `--host`    the PC's phone server (default http://127.0.0.1:8765; the PC window shows the address).
 * - `--code`    the 6-digit pairing code from the PC window (the same one a phone types in). Needed unless `--token`.
 * - `--token`   a token already paired (skips POST /pair).
 * - `--out`     the file to write (default drive.json). It is rewritten every 10 s, so stopping early (Ctrl+C) keeps it.
 * - `--seconds` how long to record (default 120).
 *
 * Needs Node 20+ and no packages. The file is `{ version: 1, host, startedAt, batches: [{ t, messages }] }`: each batch
 * is what ONE network read of the stream held (the phone page takes a read at a time: connection.ts `receiveAll`),
 * with `t` the ms since the first read, as `performance.now()` runs. Replay it with
 *   phone.html?replay=<address of the file>   (dev server only, e.g. http://localhost:5173/phone.html?replay=/drive.json,
 * with the file in ui/public/). The pairing code is never written to the file.
 */
import { writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback
}
const host = arg('host', 'http://127.0.0.1:8765').replace(/\/+$/, '')
const code = arg('code', '')
let token = arg('token', '')
const out = arg('out', 'drive.json')
const seconds = Number(arg('seconds', '120'))

if (!token && !code) {
  console.error('Give the pairing code (--code 123456) or a token (--token ...). See the top of this file.')
  process.exit(2)
}

if (!token) {
  const paired = await fetch(`${host}/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })
  if (!paired.ok) {
    console.error(`Pairing refused: ${paired.status} ${await paired.text()}`)
    process.exit(1)
  }
  const body = await paired.json()
  token = body.token
  if (!token) {
    console.error('Pairing answered without a token.')
    process.exit(1)
  }
}

const batches = []
const startedAt = new Date().toISOString()
let origin = null
const save = () => writeFileSync(out, JSON.stringify({ version: 1, host, startedAt, batches }) + '\n')

const abort = new AbortController()
const stop = () => {
  abort.abort()
}
process.on('SIGINT', stop)
setTimeout(stop, seconds * 1000)
const saver = setInterval(save, 10_000)

const response = await fetch(`${host}/events`, {
  headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
  signal: abort.signal,
}).catch((error) => {
  console.error(`Could not open the stream: ${error.message}`)
  process.exit(1)
})
if (!response.ok || !response.body) {
  console.error(`The stream answered ${response.status}.`)
  process.exit(1)
}
console.log(`Recording ${seconds} s to ${out} ... (Ctrl+C to stop early)`)

// The same parsing as the page's (src/phone/sse.ts): `data:` lines, a blank line after each event.
let buffer = ''
let data = []
let read = []
const takeLine = (line) => {
  if (line === '') {
    if (data.length > 0) {
      try {
        read.push(JSON.parse(data.join('\n')))
      } catch {
        // Not a message: skipped.
      }
    }
    data = []
  } else if (line.startsWith('data:')) {
    data.push(line.slice(line.startsWith('data: ') ? 6 : 5))
  }
}
const decoder = new TextDecoder()
try {
  for await (const chunk of response.body) {
    const now = performance.now()
    origin ??= now
    buffer += decoder.decode(chunk, { stream: true })
    let end = buffer.search(/\r\n|\r|\n/)
    while (end >= 0) {
      const line = buffer.slice(0, end)
      const length = buffer.startsWith('\r\n', end) ? 2 : 1
      if (buffer[end] === '\r' && end + 1 === buffer.length) break
      buffer = buffer.slice(end + length)
      takeLine(line)
      end = buffer.search(/\r\n|\r|\n/)
    }
    if (read.length > 0) {
      batches.push({ t: Math.round((now - origin) * 10) / 10, messages: read })
      read = []
    }
  }
} catch (error) {
  if (error.name !== 'AbortError') console.error(`Stream ended: ${error.message}`)
}
clearInterval(saver)
save()
const telemetry = batches.reduce((n, b) => n + b.messages.filter((m) => m.type === 'telemetry').length, 0)
console.log(`Saved ${batches.length} reads, ${telemetry} telemetry samples, to ${out}`)
process.exit(0)
