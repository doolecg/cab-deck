import type { HostMessage } from '../shared/host'
import { loadMapData } from '../cabin/maps/mapData'
import { fromLngLat } from '../cabin/maps/projection'
import { receiveAll } from './connection'
import { syntheticRecording, type Recording } from './syntheticDrive'

/**
 * Plays a recorded drive into the page (`phone.html?replay=<address of the recording>`), development builds only
 * (main.tsx loads this behind `import.meta.env.DEV`, so it isn't in the page that is shipped). The recording is
 * what `scripts/record-phone.mjs` saves from a real PC: reads of the events stream with the time each arrived. Each
 * read goes in at its own time through `receiveAll`, the very function the real stream's reads go through, so the
 * page's smoothing, route and camera run as they do on a phone.
 *
 * `replay=synthetic` makes one up (syntheticDrive.ts: corners on arcs, noise, uneven reads) with no file to record;
 * `&noise=<m>`, `&headingnoise=<deg>`, `&seed=<n>` change it. `&map` keeps the recording's `map` message (the real
 * map's address; it needs a PC to serve it), else it's left out and the development map (public/dev-map) is used if
 * there is one. `&loop` plays it again when it ends. `&wobble` starts the measurement (wobble.ts).
 */

/** The messages the page takes at connection, kept the same on every loop. */
function isKept(message: HostMessage, keepMap: boolean): boolean {
  return keepMap || message.type !== 'map'
}

async function load(source: string, params: URLSearchParams, origin: [number, number]): Promise<Recording> {
  if (source === 'synthetic') {
    return syntheticRecording({
      origin,
      seed: Number(params.get('seed') ?? 7),
      positionNoise: Number(params.get('noise') ?? 0.25),
      headingNoise: Number(params.get('headingnoise') ?? 0.4),
      seconds: Number(params.get('seconds') ?? 120),
    })
  }
  const response = await fetch(source)
  if (!response.ok) throw new Error(`The recording ${source} answered ${response.status}`)
  const recording = (await response.json()) as Recording
  if (recording.version !== 1 || !Array.isArray(recording.batches)) throw new Error('Not a recording (version 1)')
  return recording
}

export async function playReplay(source: string, params: URLSearchParams): Promise<void> {
  const map = await loadMapData()
  const origin = map ? fromLngLat(...map.centre) : ([0, 0] as [number, number])
  const recording = await load(source, params, origin)
  const keepMap = params.has('map')
  const loop = params.has('loop')
  if (params.has('wobble')) void import('./wobble').then(({ startWobble }) => startWobble())

  const play = () => {
    const started = performance.now()
    for (const batch of recording.batches) {
      const messages = batch.messages.filter((message) => isKept(message, keepMap))
      if (messages.length === 0) continue
      setTimeout(() => receiveAll(messages), Math.max(0, batch.t - (performance.now() - started)))
    }
    const end = recording.batches.at(-1)?.t ?? 0
    if (loop) setTimeout(play, end + 500)
  }
  play()
}
