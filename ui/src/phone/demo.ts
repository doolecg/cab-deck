import type { HostMessage } from '../shared/host'
import { loadMapData } from '../cabin/maps/mapData'
import { fromLngLat } from '../cabin/maps/projection'
import { receive, receiveAll } from './connection'
import {
  DEMO_FUEL_WARNING,
  DEMO_TANK,
  demoBumpAt,
  demoCondition,
  demoJob,
  demoLength,
  demoNodes,
  demoPlace,
  demoRouteMessages,
  demoSpeed,
  demoStartTime,
  demoTelemetry,
} from './demoDrive'
import { nextBurstMs, seededRandom } from './jitter'
import { type MediaAction, onDemoPress } from './media'

/**
 * Plays the demo drive (demoDrive.ts) into the page as the PC would (`phone.html?demo`): on the development map
 * (public/dev-map) when there is one, else on the plain ground. Loaded only for the demo (main.tsx), so it isn't in
 * the page otherwise.
 *
 * `&night` at night, `&mph` in miles, `&pair` the pairing screen first (it takes 123456), `&lowfuel` the tank from
 * amber into red, `&notank` a truck that doesn't say its tank (an older plugin: the range chip), `&noroute` no
 * route in the game's GPS, `&late` a delivery due before the truck can get there. `&tired` the driver under an hour from rest (then overdue), `&damaged` a worn truck and a
 * knocked-about load, `&nocargo` on the way to pick the cargo up (no cargo on). `&oled` the black night theme
 * (main.tsx). Each time round the route is new, so the grey of the route driven starts again. `&jitter` the telemetry in uneven bursts, as a busy Wi-Fi delivers it; `&raw` draws the
 * truck as the cab's map does (main.tsx), to see what the smoothing does. `&town` drives it as in a town (the
 * camera's close, tilted town look). `&coach` drives a coach.
 */
export async function playDemo(params: URLSearchParams): Promise<void> {
  const night = params.has('night')
  const low = params.has('lowfuel')
  const noRoute = params.has('noroute')
  const town = params.has('town')
  // The development map, if the dev server has one (mapData.ts starts on it in a browser).
  const map = await loadMapData()
  const origin = map ? fromLngLat(...map.centre) : ([0, 0] as [number, number])
  const nodes = demoNodes(origin)
  const length = demoLength(nodes)
  const startTime = demoStartTime(night)

  receive({ type: 'game', running: true })
  // A song on the music row, its buttons working on it here (there is no PC to ask).
  const song = { type: 'nowPlaying', source: 'spotify', title: 'Song title', artist: 'Artist', playing: true } as const
  let playing = true
  const press = (action: MediaAction) => {
    if (action === 'playPause') playing = !playing
    receive({ ...song, playing })
  }
  onDemoPress(press)
  receive(song)
  receive({ type: 'units', mph: params.has('mph') })
  receive({ type: 'mapBlock', hvt: false, language: null })
  receive({
    type: 'truck',
    data: {
      // `&coach`: a coach of the Coaches DLC (its passengers' ring in the cargo ring's place).
      ...(params.has('coach')
        ? { brandId: 'volvo', brand: 'Volvo', id: 'vehicle.volvo.9700_23', name: '9700' }
        : { brandId: 'daf', brand: 'DAF', id: 'vehicle.daf.2021', name: 'XG+' }),
      ...(params.has('notank') ? {} : { fuelCapacity: DEMO_TANK, fuelWarningFactor: DEMO_FUEL_WARNING }),
    },
  })
  receive({ type: 'job', data: { ...demoJob(startTime, params.has('late')), cargoLoaded: !params.has('nocargo') } })
  const condition = { tired: params.has('tired'), damaged: params.has('damaged') }
  const bumpAt = demoBumpAt()
  let bumps = 0

  let route = 0
  let along = 0
  let seconds = 0
  let gameTime = startTime
  let next = -1
  const startRoute = () => {
    route += 1
    along = 0
    next = -1
    if (noRoute) return
    for (const message of demoRouteMessages(route, nodes)) receive(message)
  }
  startRoute()

  // With `&jitter`, held back and let go in bursts.
  const random = seededRandom(Date.now())
  const held: HostMessage[] = []
  const send = params.has('jitter') ? (message: HostMessage) => held.push(message) : receive
  if (params.has('jitter')) {
    const release = () => {
      if (held.length > 0) receiveAll(held.splice(0))
      setTimeout(release, nextBurstMs(random))
    }
    release()
  }

  let last = performance.now()
  // Twenty a second, as the phone server sends telemetry.
  setInterval(() => {
    const now = performance.now()
    const dt = Math.min(0.5, (now - last) / 1000)
    last = now
    seconds += dt
    // A game minute every three seconds.
    gameTime += dt / 3
    const speed = demoSpeed(along, seconds)
    // A corner taken a little fast, each time round: the load takes a knock.
    if (along < bumpAt && along + speed * dt >= bumpAt) bumps += 1
    along += speed * dt
    if (along >= length) {
      // Arrived: a moment's stop, then the drive again from the start.
      if (!noRoute) receive({ type: 'route', id: null, nodes: null })
      startRoute()
    }
    const place = demoPlace(nodes, along)
    if (place.next !== next && !noRoute) {
      next = place.next
      send({ type: 'routeNext', next })
    }
    const telemetry = demoTelemetry(nodes, along, speed, gameTime, night, low)
    send({
      type: 'telemetry',
      data: {
        ...(noRoute ? { ...telemetry, navigationDistance: 0, navigationTime: 0 } : telemetry),
        ...demoCondition(gameTime - startTime, bumps, condition),
        // In a town's local scale, so the camera takes its close, tilted town look.
        ...(town ? { localScale: 3 } : {}),
      },
    })
  }, 50)
}
