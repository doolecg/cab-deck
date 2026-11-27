import { type ReactNode, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { realMinutesLeft } from '../../shared/clocks'
import { formatGameTime, formatTripDistance, formatTripTime } from '../../shared/format'
import {
  blocksOf,
  GAUGE_BLOCKS,
  cargoRing,
  fuelRing,
  type GaugeLevel,
  healthRing,
  isCoach,
  passengersRing,
  restRing,
} from '../../shared/gauges'
import { cabClock } from '../../shared/host'
import { deadlineCheck } from '../../shared/tripChecks'
import { destinationView, formatDeadline } from '../dashboard/destination'
import { useClockStyle } from '../state/hooks'
import { useMinuteNow } from '../state/minuteNow'
import { usePassengerMood } from '../state/passengerMood'
import { useLive } from '../state/store'
import { useText } from '../state/text'
import { overviewPadding } from '../../phone/overview'
import { overviewLiveMap } from './liveMap'
import { useMapData } from './mapData'
import { nextStop } from './nextStop'
import { changeRoute } from './routeChange'
import { openMapSearch } from './searchRequest'

/**
 * The trip, as the phone's dash strip has it (phone/MapScreen.tsx), for the Maps app's bottom left, beside the zoom
 * buttons, where the road ahead stays clear: ARRIVE (the PC's own clock when the truck gets there, and the real minutes
 * it takes: the game runs 19 to 1), IN GAME (the arrival on the truck's clock, with the game's time and distance
 * left), with a delivery on whether it makes its deadline, and the four gauges two by two (fuel range, rest, the
 * truck's health, the cargo; a coach's passengers, Cab Deck's estimate of their mood). Nothing without a route. Big, plain
 * type on a dense card: the truck's screen is small and soft.
 * Under them, Google Maps' car view's row of actions: end the route (not a job's: its destination is the game's), other
 * routes and add a stop (both through the search panel, which offers the routes there and takes the stop), and the
 * whole route on the map.
 */
export function TripCard() {
  const text = useText()
  const clock = useClockStyle()
  const now = useMinuteNow()
  const live = useLive(
    useShallow((state) => ({
      telemetry: state.telemetry,
      truck: state.truck,
      job: state.job,
      mph: state.mph,
      clockShift: state.clockShift,
      route: state.route,
      stops: state.routeStops,
      next: state.routeNext,
    })),
  )
  const mood = usePassengerMood((state) => state.score)
  const data = useMapData()
  const { telemetry, job, mph, clockShift } = live
  if (!telemetry || !(telemetry.navigationDistance > 0)) return null
  const words = text.trip
  const cab = cabClock(telemetry, clockShift)
  const gameMinutes = telemetry.navigationTime / 60
  const real = realMinutesLeft(telemetry.navigationTime)
  // The PC's own clock at arrival, in the cab's own 12- or 24-hour style (as the truck's clock is).
  const there = new Date(now + real * 60_000)
  const arrives = formatGameTime(there.getHours() * 60 + there.getMinutes(), clock)
  const deadline = deadlineCheck(telemetry, job, isCoach(live.truck))
  const stop = live.route
    ? nextStop(live.stops, live.route.distances, live.next, telemetry.navigationDistance, telemetry.navigationTime)
    : null
  let box: ReactNode = null
  if (deadline) {
    const late = deadline.past || deadline.spare < 0
    const due = text.arriveBy(formatDeadline(deadline.due + (cab - telemetry.gameTime), cab, text.days, clock))
    box = (
      // Green whenever it's on time, however little is spare (owner 2026-11-27); red once late.
      <div className={`trip-ontime ${late ? 'bad' : 'ok'}`}>
        <span className="trip-ontime-title">
          {late ? <WarningIcon /> : <CheckIcon />}
          {!late ? words.onTime : deadline.past ? text.late : `${text.late} · ${formatTripTime(-deadline.spare, text)}`}
        </span>
        <span className="trip-ontime-due">{late ? due : `${due} · +${formatTripTime(deadline.spare, text)}`}</span>
      </div>
    )
  }
  const fuel = fuelRing(telemetry, live.truck, text.decimal, mph)
  const rest = restRing(telemetry)
  const health = healthRing(telemetry)
  const cargo = cargoRing(telemetry, job)
  const passengers = passengersRing(mood)
  const end = live.route?.nodes.at(-1)?.position ?? null
  const destination = destinationView(job, end, telemetry, data?.labels ?? [], text, clockShift, clock, mph)
  const unknown = '—'
  const percent = (value: number | null) => (value === null ? unknown : `${value}%`)
  return (
    <section className="trip-card glass">
      <div className="trip-top">
        <div className="trip-col">
          <span className="trip-label">{words.arrive}</span>
          <time className="trip-time">{arrives}</time>
          <span className="trip-sub">
            {words.realTime} · {formatTripTime(Math.max(1, Math.round(real)), text)}
          </span>
        </div>
        <div className="trip-col">
          <span className="trip-label">{words.inGame}</span>
          <span className="trip-time">{formatGameTime(Math.round(cab + gameMinutes), clock)}</span>
          <span className="trip-sub">
            {formatTripTime(gameMinutes, text)} · {formatTripDistance(telemetry.navigationDistance, text.decimal, mph)}
          </span>
          {stop && (
            <span className="trip-sub trip-next-stop">
              {words.nextStop} · {formatTripDistance(stop.distance, text.decimal, mph)}
            </span>
          )}
        </div>
      </div>
      {destination && (
        // Where the trip goes, on one line: pick up, deliver, or the town the route ends at (owner 2026-11-27).
        <p className={destination.late ? 'trip-dest late' : 'trip-dest'}>
          <FlagIcon />
          <span className="trip-dest-kicker">{destination.kicker}</span>
          <span className="trip-dest-title">
            {destination.subtitle ? `${destination.title} · ${destination.subtitle}` : destination.title}
          </span>
        </p>
      )}
      {box}
      <div className="trip-gauges">
        <Gauge
          level={fuel.level}
          share={fuel.share}
          icon={<FuelIcon />}
          name={words.fuel}
          value={fuel.range ?? percent(fuel.percent)}
        />
        <Gauge
          level={rest.level}
          share={rest.share}
          icon={<RestIcon />}
          name={words.rest}
          value={rest.left === null ? unknown : rest.left === 0 ? words.restNow : formatTripTime(rest.left, text)}
        />
        <Gauge
          level={health.level}
          share={health.share}
          icon={<TruckIcon />}
          name={words.truck}
          value={percent(health.percent)}
        />
        {isCoach(live.truck) ? (
          <Gauge
            level={passengers.level}
            share={passengers.share}
            icon={<PassengersIcon />}
            name={words.passengers}
            value={percent(passengers.percent)}
          />
        ) : (
          <Gauge
            level={cargo.level}
            share={cargo.share}
            icon={<CargoIcon />}
            name={words.cargo}
            value={percent(cargo.percent)}
          />
        )}
      </div>
      <TripActions job={job !== null} />
    </section>
  )
}

/** The whole route ahead on the map, in the part the cards at its left and top leave free: measured as they are now. */
function showWholeRoute() {
  const map = document.querySelector('.map-tile .map-window')?.getBoundingClientRect()
  if (!map) return
  const covers = ['.map-left', '.map-trip', '.map-rail', '.map-zoom-dock']
    .map((selector) => document.querySelector(selector)?.getBoundingClientRect())
    .filter((rect) => rect !== undefined)
  overviewLiveMap(overviewPadding(map, covers))
}

/** End route, other routes, add stop and route overview: round buttons of 52 px at least, each named for assistive tech. */
function TripActions({ job }: { job: boolean }) {
  const text = useText()
  const words = text.trip
  const ending = useRef(false)
  const end = async () => {
    if (ending.current) return
    ending.current = true
    await changeRoute('end')
    ending.current = false
  }
  return (
    <div className="trip-actions">
      {!job && (
        <button type="button" className="trip-action end" aria-label={text.destinations.endRoute} onClick={end}>
          <Icon>
            <path d="M6 6l12 12M18 6 6 18" />
          </Icon>
        </button>
      )}
      <button type="button" className="trip-action" aria-label={text.destinations.plans.other} onClick={openMapSearch}>
        <Icon>
          <path d="M6 3v6a4 4 0 0 0 4 4h4a4 4 0 0 1 4 4v4" />
          <path d="m15 18 3 3 3-3M3 6l3-3 3 3" />
        </Icon>
      </button>
      <button type="button" className="trip-action" aria-label={text.destinations.addStop} onClick={openMapSearch}>
        <Icon>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v8M8 12h8" />
        </Icon>
      </button>
      <button type="button" className="trip-action" aria-label={words.overview} onClick={showWholeRoute}>
        <Icon>
          <circle cx="6" cy="19" r="2.5" />
          <circle cx="18" cy="5" r="2.5" />
          <path d="M8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5" />
        </Icon>
      </button>
    </div>
  )
}

const BLOCKS = Array.from({ length: GAUGE_BLOCKS }, (_, block) => block)

/** One gauge: its symbol, a bar of GAUGE_BLOCKS thin blocks (as many lit as the share says, in the level's colour: fine, amber,
 * red; none while there is nothing to say) and its figure. Read as one: its name and the figure. */
function Gauge(props: { level: GaugeLevel; share: number; icon: ReactNode; name: string; value: string }) {
  const lit = blocksOf(props.share, props.level)
  return (
    <div className={`trip-gauge ${props.level}`} role="img" aria-label={`${props.name} ${props.value}`}>
      {props.icon}
      <span className="trip-bar" aria-hidden>
        {BLOCKS.map((block) => (
          <i key={block} className={block < lit ? 'on' : undefined} />
        ))}
      </span>
      <b className="trip-value" aria-hidden>
        {props.value}
      </b>
    </div>
  )
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg className="trip-icon" viewBox="0 0 24 24" aria-hidden>
      {children}
    </svg>
  )
}

/** The icons are Lucide's, as the phone's. */
/** A flag ("flag"), Lucide's: where the trip goes. */
function FlagIcon() {
  return (
    <Icon>
      <path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.33 2q2 0 3.67-.8a.5.5 0 0 1 .7.46v9.92a1 1 0 0 1-.4.8 6 6 0 0 1-3.6 1.2c-2.33 0-4.33-2-7.33-2-1.47 0-2.67.27-3.6.8" />
    </Icon>
  )
}

function CheckIcon() {
  return (
    <Icon>
      <path d="M20 6 9 17l-5-5" />
    </Icon>
  )
}

function WarningIcon() {
  return (
    <Icon>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </Icon>
  )
}

function FuelIcon() {
  return (
    <Icon>
      <path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0v-6.998a2 2 0 0 0-.59-1.42L18 5" />
      <path d="M14 21V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v16" />
      <path d="M2 21h13" />
      <path d="M3 9h11" />
    </Icon>
  )
}

function RestIcon() {
  return (
    <Icon>
      <path d="M2 4v16" />
      <path d="M2 8h18a2 2 0 0 1 2 2v10" />
      <path d="M2 17h20" />
      <path d="M6 8v9" />
    </Icon>
  )
}

function TruckIcon() {
  return (
    <Icon>
      <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" />
      <path d="M15 18H9" />
      <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14" />
      <circle cx="17" cy="18" r="2" />
      <circle cx="7" cy="18" r="2" />
    </Icon>
  )
}

function CargoIcon() {
  return (
    <Icon>
      <path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z" />
      <path d="M12 22V12" />
      <polyline points="3.29 7 12 12 20.71 7" />
      <path d="m7.5 4.27 9 5.15" />
    </Icon>
  )
}

function PassengersIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="10" />
      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
      <line x1="9" x2="9.01" y1="9" y2="9" />
      <line x1="15" x2="15.01" y1="9" y2="9" />
    </Icon>
  )
}
