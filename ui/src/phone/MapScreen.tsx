import {
  lazy,
  type PointerEvent,
  type ReactNode,
  Suspense,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useShallow } from 'zustand/react/shallow'
import { destinationView, formatDeadline } from '../cabin/dashboard/destination'
import { MapWeather } from '../cabin/dashboard/MapWeather'
import { hvtMapMessage } from '../cabin/maps/blockedMap'
import { instructionFor, useGuidance } from '../cabin/maps/guidanceShown'
import {
  enableTouchGestures,
  followBearing,
  northUpLiveMap,
  overviewLiveMap,
  recentreLiveMap,
  setLiveMapAppearance,
  setLiveMapInset,
  showLiveMap,
  useMapBrowsing,
  useRouteAhead,
} from '../cabin/maps/liveMap'
import { LaneStrip } from '../cabin/maps/LaneStrip'
import { ManeuverGlyph } from '../cabin/maps/ManeuverGlyph'
import { type MapData, useMapData, useMapScale } from '../cabin/maps/mapData'
import { usePlaces } from '../cabin/maps/places'
import { useTruckAt } from '../cabin/maps/truckAt'
import { groundColor } from '../cabin/maps/style'
import type { Appearance } from '../cabin/state/appearance'
import { useMinuteNow } from '../cabin/state/minuteNow'
import { usePassengerMood } from '../cabin/state/passengerMood'
import { useCabin, useLive } from '../cabin/state/store'
import { useText } from '../cabin/state/text'
import { cabClock, type JobInfo, type Telemetry } from '../shared/host'
import { setBlackNight, useBlackNight } from './blackNight'
import { setThemeChoice, useThemeChoice } from './theme'
import { openTruckScreen, useTruckScreen } from './screenLink'

/** The truck screen over the whole phone, loaded only when opened (TruckScreen.tsx). */
const TruckScreen = lazy(() => import('./TruckScreen'))
import { setDriveLook, setMapColours, useMapLook } from './mapLook'
import { gameClockText, realClockFormat, realMinutesLeft } from '../shared/clocks'
import { forget, usePhone } from './connection'
import { fuelRangeText } from '../shared/fuel'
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
} from '../shared/gauges'
import { useAudio, installAudioUnlock, unlockAudio, playBeep } from './audio'
import { SOURCE_COLOURS, SOURCE_NAMES, sendMedia, toggleMusicRow, useMusicRow, useNowPlayingState } from './media'
import { overviewPadding } from './overview'
import { overspeedStep, QUIET } from './overspeed'
import { setBeep, setVoice, useSoundSettings } from './soundSettings'
import { speechAvailable, useSpeech } from './speech'
import { isTap, setSheetOpen, sheetCover, swipeOf, useSheet } from './sheet'
import { phoneStrings } from './strings'
import { speedsOf, splitDistance, type Trip, tripOf } from './trip'
import { deadlineCheck, sameChecks, type TripCheck, tripChecks } from '../shared/tripChecks'
import { MagnifierIcon } from './searchIcon'
import { PlaceChips } from '../cabin/maps/PlaceChips'
import { clearPick, useMapPick } from '../cabin/maps/mapPick'
import { openSearch, useRouteToast, useSearchOpen } from './search'
import { SearchSheet } from './SearchSheet'
import { puckMarkup } from '../cabin/maps/puckModel'
import { nearestStops, stopChips } from './stopsAhead'
import { speakNow, useVoiceGuidance } from './useVoiceGuidance'
import { armKeepAwake, setKeepScreenOn, useKeepAwake } from './wakeLock'

/**
 * The phone's drive screen, as docs/cabdeck-map-look.html draws it: the cab's own live map full bleed (following
 * the truck, tilted behind it), the next turn on top, the speed and the limit bottom left, the trip in a sheet at the
 * bottom, and round buttons for north up and back to the truck. What the link to the PC or the game is up to shows
 * over it. In landscape the turn and the trip go to a column at the side (phone.css).
 *
 * Glanceable first: the turn's distance and the speed are the biggest things on it, in figures that don't shift as
 * they change. Every text is on a solid card (never straight on the map), and palette.test.ts checks its contrast.
 */
export function MapScreen({ appearance }: { appearance: Appearance }) {
  const data = useMapData()
  useOverspeedBeep()
  useVoiceGuidance()
  useEffect(
    () =>
      installAudioUnlock(() => {
        const { voice, beep } = useSoundSettings.getState()
        return voice || beep
      }),
    [],
  )
  const hvtMap = useLive((state) => state.hvtMap)
  const chosen = useLive((state) => state.chosenLanguage)
  const truckScreen = useTruckScreen((state) => state.open)
  return (
    <main className="drive">
      {hvtMap ? (
        <div className="drive-ground" style={{ background: groundColor(appearance) }} />
      ) : data ? (
        <PhoneMap data={data} appearance={appearance} />
      ) : (
        <PlainGround appearance={appearance} />
      )}
      <div className="drive-sky" aria-hidden />
      <div className="drive-panel">
        <div className="drive-top">
          <LinkBanner noMap={data === null} />
          <AwakeChip />
          <SoundChip />
          <TurnCard />
          {data && <BrowsePlaceChips />}
        </div>
        <TripSheet data={data ?? null} appearance={appearance} />
      </div>
      <div className="drive-row">
        <Speeds />
        {data ? <MapButtons /> : <MusicOnly />}
      </div>
      <TurnAnnouncer />
      {data && <SearchPanel />}
      <RouteToast />
      <Waiting hvtMessage={hvtMap ? hvtMapMessage(chosen ?? hvtMap.language) : null} />
      {truckScreen && (
        <Suspense fallback={null}>
          <TruckScreen />
        </Suspense>
      )}
    </main>
  )
}

/** The cab's live map (cabin/maps/liveMap.ts), shown here and moved by the player's fingers. */
function PhoneMap({ data, appearance }: { data: MapData; appearance: Appearance }) {
  const host = useRef<HTMLDivElement>(null)
  const appearanceRef = useRef(appearance)
  useLayoutEffect(() => {
    appearanceRef.current = appearance
  })
  useEffect(() => {
    if (!host.current) return
    enableTouchGestures()
    return showLiveMap(host.current, data, appearanceRef.current, true)
  }, [data])
  useEffect(() => setLiveMapAppearance(appearance), [appearance])
  return <div ref={host} className="drive-map" {...closeOnTap} />
}

/** Where a finger went down on the map, to tell a tap (which closes the sheet) from a drag. */
let mapDown: { x: number; y: number } | null = null

/** A tap on the map closes the trip sheet; a drag moves the map, as it would. */
const closeOnTap = {
  onPointerDown: (event: PointerEvent) => {
    mapDown = { x: event.clientX, y: event.clientY }
  },
  onPointerUp: (event: PointerEvent) => {
    if (mapDown && isTap(event.clientX - mapDown.x, event.clientY - mapDown.y)) setSheetOpen(false)
    mapDown = null
  },
}

/** No map to draw (none built yet, or still loading): the map's ground and the truck, as the map would show it. */
function PlainGround({ appearance }: { appearance: Appearance }) {
  const playing = useLive((state) => state.telemetry !== null)
  return (
    <div className="drive-ground" style={{ background: groundColor(appearance) }} {...closeOnTap}>
      {playing && (
        <div className="drive-ground-puck map-puck" aria-hidden dangerouslySetInnerHTML={{ __html: puckMarkup() }} />
      )}
    </div>
  )
}

/** The next turn, CarPlay-style but in the road-sign blue of the map look: its arrow, how far, what to do; and the
 * step right after it, tucked under the card, when it comes close behind. Not a live region: its distance changes
 * all the time (TurnAnnouncer says the turns). Without a route, nothing. */
function TurnCard() {
  const text = useText()
  const phone = phoneStrings()
  const { step, distance, lanes, then } = useGuidance()
  if (!step) return null
  const { figure, unit } = splitDistance(distance)
  const instruction = instructionFor(step, text)
  return (
    <section className="turn" aria-label={phone.nextTurn}>
      <div className="turn-card">
        <div className="turn-text">
          <div className="turn-instruction">{instruction}</div>
          <div className="turn-distance">
            {figure}
            {unit && <small>{unit}</small>}
          </div>
          {lanes && (
            <>
              {/* Eight 26 px lanes would overrun the card on a narrow phone: smaller past five. */}
              <LaneStrip lanes={lanes} size={lanes.length > 5 ? 20 : 26} />
              <span className="sr-only">
                {phone.lanes(
                  lanes.flatMap((lane, i) => (lane.lit ? [i + 1] : [])),
                  lanes.length,
                )}
              </span>
            </>
          )}
        </div>
        <div className="turn-arrow">
          <ManeuverGlyph step={step} size={48} />
        </div>
      </div>
      {then && (
        <div className="turn-then">
          <span>{text.then}</span>
          <ManeuverGlyph step={then} size={20} />
          <span className="turn-then-what">{instructionFor(then, text)}</span>
        </div>
      )}
    </section>
  )
}

/** Says each new turn to a screen reader, once, as it becomes the next one (with how far it was then): not every
 * tick of its distance. */
function TurnAnnouncer() {
  const text = useText()
  const { step, distance } = useGuidance()
  const instruction = step ? instructionFor(step, text) : null
  const [said, setSaid] = useState<{ instruction: string | null; words: string }>({ instruction: null, words: '' })
  if (instruction !== said.instruction) {
    setSaid({ instruction, words: instruction ? `${instruction}, ${distance}` : '' })
  }
  return (
    <p className="sr-only" aria-live="polite">
      {said.words}
    </p>
  )
}

/** The speed in its bubble (red with a dark ring and heavier figures when over the limit by more than a little),
 * beside the limit's sign. */
function Speeds() {
  const text = phoneStrings()
  const mph = useLive((state) => state.mph)
  const speeds = useLive(useShallow((state) => speedsOf(state.telemetry, state.mph)))
  if (!speeds) return <div className="speeds" />
  const unit = mph ? text.mph : text.kmh
  return (
    <div className="speeds">
      <div
        className={speeds.over ? 'speed-bubble over' : 'speed-bubble'}
        role="img"
        aria-label={text.speed(speeds.speed, unit, speeds.over)}
      >
        <b aria-hidden>{speeds.speed}</b>
        <i aria-hidden>{unit}</i>
      </div>
      {speeds.limit > 0 && (
        <div
          className={speeds.limit >= 100 ? 'limit-sign three' : 'limit-sign'}
          role="img"
          aria-label={text.speedLimit(speeds.limit)}
        >
          {speeds.limit}
        </div>
      )}
      <MapWeather className="weather-sign" size={30} />
    </div>
  )
}

/** Spoken turn directions, on or off (off unless the player turns them on). Turning on says the next turn at once, from
 * the tap, so it works on a phone that only lets speech start from one. */
function VoiceButton() {
  const phone = phoneStrings()
  const on = useSoundSettings((state) => state.voice)
  return (
    <button
      type="button"
      className="fab fab-voice"
      aria-label={on ? phone.voiceOn : phone.voiceOff}
      aria-pressed={on}
      onClick={() => {
        setVoice(!on)
        if (!on) speakNow()
      }}
    >
      {on ? <VolumeIcon /> : <VolumeOffIcon />}
    </button>
  )
}

/** With no map built there is nothing to search or turn, but the music's button still is. */
function MusicOnly() {
  const full = useSheetFull()
  return <div className="fabs">{!full && <MusicButton />}</div>
}

/** The music row's button, under the voice's: opens and closes the row in the sheet while the sheet is compact (an open
 * sheet has the row already). Coloured as the player playing is. */
function MusicButton() {
  const phone = phoneStrings()
  const open = useMusicRow((state) => state.open)
  const source = useNowPlayingState((state) => state.now?.source ?? null)
  const style = source ? { background: SOURCE_COLOURS[source], color: '#ffffff' } : undefined
  return (
    <button
      type="button"
      className="fab fab-music"
      aria-label={phone.music}
      aria-pressed={open}
      style={style}
      onClick={toggleMusicRow}
    >
      <MusicIcon />
    </button>
  )
}

/** The sheet's now-playing row: the player's square, the song and the player, and previous, play or pause, next (each a
 * 44 px target). What plays is the cab's to say (media.ts): a press asks the PC, and the row changes when the cab does.
 * With nothing known, a quiet word, and play still there (it starts the player that played last). */
function MusicRow() {
  const phone = phoneStrings()
  const now = useNowPlayingState((state) => state.now)
  const source = now?.source ?? null
  const playing = now?.playing ?? false
  return (
    <div className="music" role="group" aria-label={phone.music}>
      <span className="music-source" style={source ? { background: SOURCE_COLOURS[source] } : undefined} aria-hidden>
        <MusicIcon />
      </span>
      <span className="music-title">
        {now && source ? (
          <>
            {now.title || phone.musicUntitled} · {SOURCE_NAMES[source]}
            {now.artist && <span className="sr-only">, {now.artist}</span>}
          </>
        ) : (
          phone.musicNothing
        )}
      </span>
      <button
        type="button"
        className="music-button"
        aria-label={phone.musicPrevious}
        onClick={() => void sendMedia('previous')}
      >
        <SkipBackIcon />
      </button>
      <button
        type="button"
        className="music-button music-play"
        aria-label={playing ? phone.musicPause : phone.musicPlay}
        onClick={() => void sendMedia('playPause')}
      >
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <button
        type="button"
        className="music-button"
        aria-label={phone.musicNext}
        onClick={() => void sendMedia('next')}
      >
        <SkipForwardIcon />
      </button>
    </div>
  )
}

/** The whole route ahead on the map, in the part the turn card and the trip sheet leave free: measured now, as they
 * are (the sheet open or compact, the screen turned). */
function showWholeRoute() {
  const rect = (element: Element | null) => element?.getBoundingClientRect() ?? null
  const map = rect(document.querySelector('.drive-map'))
  if (!map) return
  const covers = [rect(document.querySelector('.drive-top')), rect(document.querySelector('.sheet'))]
  overviewLiveMap(
    overviewPadding(
      map,
      covers.filter((cover) => cover !== null),
    ),
  )
}

/** The place search, over the drive screen while it's open. A place picked on the map (tapping its pin, browsing) opens
 * it straight on that place's card, as a stop chip does. */
function SearchPanel() {
  const open = useSearchOpen((state) => state.open)
  const picked = useMapPick((state) => state.place)
  useEffect(() => {
    if (!picked) return
    openSearch(picked)
    clearPick()
  }, [picked])
  return open ? <SearchSheet /> : null
}

/** The place filter (the same chips as the cab's), while the map is browsed away from the truck. */
function BrowsePlaceChips() {
  const browsing = useMapBrowsing((state) => state.browsing)
  return browsing ? <PlaceChips className="phone-places" /> : null
}

/** What the last route change said, for a few seconds: always in the page, so a screen reader announces it. */
function RouteToast() {
  const message = useRouteToast((state) => state.message)
  return (
    <div className="route-toast" role="status">
      {message}
    </div>
  )
}

/** North up (the compass, turning with the map) and, once the map is moved or turned north up, back to the truck. */
function MapButtons() {
  const text = phoneStrings()
  const full = useSheetFull()
  const browsing = useMapBrowsing((state) => state.browsing)
  const overview = useMapBrowsing((state) => state.overview)
  const hasRoute = useLive((state) => state.route !== null)
  const dial = useRef<SVGSVGElement>(null)
  useEffect(
    () =>
      followBearing((bearing) => {
        if (dial.current) dial.current.style.transform = `rotate(${-bearing}deg)`
      }),
    [],
  )
  return (
    <div className="fabs">
      <button type="button" className="fab fab-search" aria-label={text.search} onClick={() => openSearch()}>
        <MagnifierIcon />
      </button>
      {hasRoute && (
        <button
          type="button"
          className="fab fab-overview"
          aria-label={text.overview}
          aria-pressed={overview}
          onClick={overview ? recentreLiveMap : showWholeRoute}
        >
          <RouteIcon />
        </button>
      )}
      {speechAvailable() && <VoiceButton />}
      {!full && <MusicButton />}
      {browsing && (
        <button type="button" className="fab fab-recentre" aria-label={text.recentre} onClick={recentreLiveMap}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M20.5 3.5 3.8 10.6c-.8.4-.7 1.6.2 1.8l6.6 1.1 1.1 6.6c.2.9 1.4 1 1.8.2Z" fill="currentColor" />
          </svg>
        </button>
      )}
      <button type="button" className="fab" aria-label={text.northUp} onClick={northUpLiveMap}>
        <svg ref={dial} viewBox="0 0 22 22" aria-hidden>
          <path className="north" d="M11 2 L15 13 L11 11 L7 13 Z" />
          <path d="M11 20 L7 13 L11 11 L15 13 Z" fill="currentColor" />
        </svg>
      </button>
    </div>
  )
}

/** The fuel pump, the map look's (one stroke weight with the page's other icons). */
// The gauges' symbols: Lucide's (ISC, https://lucide.dev; THIRD_PARTY_NOTICES.md), copied in so the page carries no
// icon package. Drawn on Lucide's 24-unit grid with the page's own stroke.

/** Fuel: a pump ("fuel"). */
function FuelIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0v-6.998a2 2 0 0 0-.59-1.42L18 5" />
      <path d="M14 21V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v16" />
      <path d="M2 21h13" />
      <path d="M3 9h11" />
    </svg>
  )
}

/** A route with its two ends ("route"): the whole of it on the map. */
function RouteIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M9 5h8.5a1 1 0 010 7h-11a1 1 0 000 7H15" />
      <circle cx="18" cy="19" r="3" />
      <circle cx="6" cy="5" r="3" />
    </svg>
  )
}

/** A warning sign ("triangle-alert"): a ring's in red, so it doesn't say so by its colour alone. */
function WarningIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  )
}

/** Rest: a bed ("bed"). */
function RestIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M2 4v16" />
      <path d="M2 8h18a2 2 0 0 1 2 2v10" />
      <path d="M2 17h20" />
      <path d="M6 8v9" />
    </svg>
  )
}

/** A speaker with sound waves ("volume-2"). */
function VolumeIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" />
      <path d="M16 9a5 5 0 0 1 0 6" />
      <path d="M19.364 18.364a9 9 0 0 0 0-12.728" />
    </svg>
  )
}

/** A speaker crossed out ("volume-x"). */
function VolumeOffIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M11 4.702a.7.7 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.7.7 0 0 0 11 19.298z" />
      <path d="m16.5 14.5 5-5" />
      <path d="m16.5 9.5 5 5" />
    </svg>
  )
}

/** A music note ("music"). */
function MusicIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  )
}

/** "skip-back", "skip-forward", "play" and "pause": filled, as a player's own buttons are. */
function SkipBackIcon() {
  return (
    <svg className="icon filled" viewBox="0 0 24 24" aria-hidden>
      <path d="M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z" />
      <path d="M3 20V4" />
    </svg>
  )
}

function SkipForwardIcon() {
  return (
    <svg className="icon filled" viewBox="0 0 24 24" aria-hidden>
      <path d="M21 4v16" />
      <path d="M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z" />
    </svg>
  )
}

function PlayIcon() {
  return (
    <svg className="icon filled" viewBox="0 0 24 24" aria-hidden>
      <path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z" />
    </svg>
  )
}

function PauseIcon() {
  return (
    <svg className="icon filled" viewBox="0 0 24 24" aria-hidden>
      <rect x="14" y="3" width="5" height="18" rx="1" />
      <rect x="5" y="3" width="5" height="18" rx="1" />
    </svg>
  )
}

/** A flag ("flag"): where the trip goes. */
function FlagIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.33 2q2 0 3.67-.8a.5.5 0 0 1 .7.46v9.92a1 1 0 0 1-.4.8 6 6 0 0 1-3.6 1.2c-2.33 0-4.33-2-7.33-2-1.47 0-2.67.27-3.6.8" />
    </svg>
  )
}

/** A tick ("check"): on time. */
function CheckIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

/** The truck ("truck"). */
function TruckIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" />
      <path d="M15 18H9" />
      <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14" />
      <circle cx="17" cy="18" r="2" />
      <circle cx="7" cy="18" r="2" />
    </svg>
  )
}

/** Cargo: a parcel ("package"). */
function CargoIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z" />
      <path d="M12 22V12" />
      <polyline points="3.29 7 12 12 20.71 7" />
      <path d="m7.5 4.27 9 5.15" />
    </svg>
  )
}

/** Passengers: a smile (Lucide "smile"), for a coach's ring where a truck's has the cargo. */
function PassengersIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="10" />
      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
      <line x1="9" x2="9.01" y1="9" y2="9" />
      <line x1="15" x2="15.01" y1="9" y2="9" />
    </svg>
  )
}

/** One gauge: its symbol, a bar of GAUGE_BLOCKS thin blocks (as many lit as the share says, in the level's colour: fine, amber, red;
 * none while there is nothing to say) and its figure. One name for screen readers, with the value and how it stands. */
const BLOCKS = Array.from({ length: GAUGE_BLOCKS }, (_, block) => block)

function Gauge(props: { level: GaugeLevel; share: number; icon: ReactNode; value: string; name: string }) {
  const { level, share, value, name } = props
  const lit = blocksOf(share, level)
  return (
    <div className={`gauge ${level}`} role="img" aria-label={name}>
      {props.icon}
      <span className="gauge-bar" aria-hidden>
        {BLOCKS.map((block) => (
          <i key={block} className={block < lit ? 'on' : undefined} />
        ))}
      </span>
      <b className="gauge-value" aria-hidden>
        {value}
      </b>
    </div>
  )
}

/** The four gauges, two by two: fuel (the range), rest (the time left), the truck's health and the cargo (a coach's
 * passengers: Cab Deck's estimate of their mood, the game has none). */
function Gauges() {
  const text = useText()
  const phone = phoneStrings()
  const live = useLive(
    useShallow((state) => ({ telemetry: state.telemetry, truck: state.truck, job: state.job, mph: state.mph })),
  )
  const mood = usePassengerMood((state) => state.score)
  const { telemetry } = live
  if (!telemetry) return null
  const fuel = fuelRing(telemetry, live.truck, text.decimal, live.mph)
  const rest = restRing(telemetry)
  const health = healthRing(telemetry)
  const cargo = cargoRing(telemetry, live.job)
  const passengers = passengersRing(mood)
  return (
    <div className="gauges" role="group" aria-label={phone.gauges}>
      <Gauge
        level={fuel.level}
        share={fuel.share}
        icon={<FuelIcon />}
        value={fuel.range ?? (fuel.percent === null ? phone.unknown : `${fuel.percent}%`)}
        name={phone.fuelRing(fuel.percent, fuel.range, fuel.level)}
      />
      <Gauge
        level={rest.level}
        share={rest.share}
        icon={<RestIcon />}
        value={rest.left === null ? phone.unknown : rest.left === 0 ? phone.restNow : phone.span(rest.left)}
        name={phone.restRing(rest.left, rest.overdue, rest.level)}
      />
      <Gauge
        level={health.level}
        share={health.share}
        icon={<TruckIcon />}
        value={health.percent === null ? phone.unknown : `${health.percent}%`}
        name={phone.healthRing(health.percent, health.worst, health.level)}
      />
      {isCoach(live.truck) ? (
        <Gauge
          level={passengers.level}
          share={passengers.share}
          icon={<PassengersIcon />}
          value={passengers.percent === null ? phone.unknown : `${passengers.percent}%`}
          name={phone.passengersRing(passengers.percent, passengers.level)}
        />
      ) : (
        <Gauge
          level={cargo.level}
          share={cargo.share}
          icon={<CargoIcon />}
          value={cargo.percent === null ? phone.unknown : `${cargo.percent}%`}
          name={phone.cargoRing(cargo.percent, cargo.trailer, cargo.level)}
        />
      )}
    </div>
  )
}

/** The phone's own clock, in its own 12- or 24-hour style, turning over on the minute: only this re-renders then. */
function RealClock() {
  const phone = phoneStrings()
  const format = useMemo(() => realClockFormat(), [])
  const now = useMinuteNow()
  return (
    <span className="clock">
      <span className="clock-label">{phone.realClock}</span>
      <time className="clock-time">{format.format(now)}</time>
    </span>
  )
}

/** The game's day and time, as the truck's clock reads (the cab's: its Convoy session's, its time zone's). */
function GameClock({ minutes }: { minutes: number }) {
  const text = useText()
  const phone = phoneStrings()
  const hours24 = useCabin((state) => state.hours24)
  return (
    <span className="clock">
      <span className="clock-label">{phone.gameClock}</span>
      <span className="clock-time">{gameClockText(minutes, text.days, { hours24, period: text.timeOfDay })}</span>
    </span>
  )
}

/**
 * The top of the sheet, as the dash strip draws it: ARRIVE (the phone's own clock when the truck gets there, and the
 * real minutes it takes: the game's time runs 19 to 1), IN GAME (the arrival on the truck's clock, and the game's time
 * and distance left) and, with a delivery on, whether it makes its deadline (tripChecks.ts): on time with how much to
 * spare, or how late. With no job the box is left out and the two columns take its place.
 */
function TripSummary(props: { trip: Trip; telemetry: Telemetry; job: JobInfo | null; clockShift: number }) {
  const { trip, telemetry, job, clockShift } = props
  const text = useText()
  const phone = phoneStrings()
  const hours24 = useCabin((state) => state.hours24)
  const format = useMemo(() => realClockFormat(), [])
  const now = useMinuteNow()
  const minutes = realMinutesLeft(telemetry.navigationTime)
  const arrives = format.format(now + minutes * 60_000)
  const coach = useLive((state) => isCoach(state.truck))
  const deadline = deadlineCheck(telemetry, job, coach)
  let box: ReactNode = null
  if (deadline) {
    const cab = cabClock(telemetry, clockShift)
    const due = formatDeadline(deadline.due + (cab - telemetry.gameTime), cab, text.days, {
      hours24,
      period: text.timeOfDay,
    })
    const late = deadline.past || deadline.spare < 0
    box = (
      // Green whenever it's on time, however little is spare (owner 2026-11-27); red once late.
      <div className={`ontime ${late ? 'bad' : 'ok'}`}>
        <span className="ontime-title">
          {late ? <WarningIcon /> : <CheckIcon />}
          {deadline.past ? phone.pastDeadline : late ? phone.minutesLate(phone.span(-deadline.spare)) : phone.onTime}
        </span>
        <span className="ontime-due">
          {late ? phone.dueOnly(due) : phone.dueSpare(due, phone.span(deadline.spare))}
        </span>
      </div>
    )
  }
  return (
    <div className={box ? 'trip-top' : 'trip-top no-box'}>
      <div className="trip-col">
        <span className="trip-label">{phone.arrive}</span>
        <time className="trip-time">{arrives}</time>
        <span className="trip-sub">{phone.arriveReal(phone.span(Math.max(1, Math.round(minutes))))}</span>
      </div>
      <div className="trip-col">
        <span className="trip-label">{phone.inGame}</span>
        <span className="trip-time">{trip.arrival}</span>
        <span className="trip-sub">
          {trip.time} · {trip.distance}
        </span>
        {trip.nextStop && <span className="trip-sub trip-next-stop">{trip.nextStop}</span>}
      </div>
      {box}
    </div>
  )
}

/**
 * What the trip needs before it ends (tripChecks.ts), as chips under the gauges: a rest that falls due on the way, a
 * tank that won't last (the deadline is the on-time box's, TripSummary). Open, all of them; compact (driving), only the ones to act
 * on, two at most. Each says its level in its words too, not by its colour alone: red ones are the ones that are late,
 * overdue or low.
 */
function TripChips({ compact }: { compact: boolean }) {
  const text = useText()
  const phone = phoneStrings()
  const mph = useLive((state) => state.mph)
  const job = useLive((state) => state.job)
  const truck = useLive((state) => state.truck)
  const telemetry = useLive(
    useShallow((state) => {
      const t = state.telemetry
      return t
        ? {
            gameTime: t.gameTime,
            navigationTime: t.navigationTime,
            navigationDistance: t.navigationDistance,
            fuel: t.fuel,
            fuelRange: t.fuelRange,
            nextRestStop: t.nextRestStop,
            restKnown: t.restKnown,
          }
        : null
    }),
  )
  // What was showing a moment ago, so the rest and fuel checks hold at their edge (set during render, as
  // TurnAnnouncer does: the chips never lag a frame behind).
  const [checks, setChecks] = useState<TripCheck[]>([])
  const fuelLevel = telemetry ? fuelRing(telemetry, truck, text.decimal, mph).level : 'quiet'
  const next = telemetry ? tripChecks({ telemetry, job, fuelLevel }, checks) : []
  if (!sameChecks(next, checks)) setChecks(next)
  // The deadline is the on-time box's (TripSummary), not a chip.
  const others = checks.filter((check) => check.kind !== 'deadline')
  const shown = compact ? others.filter((check) => check.level !== 'ok').slice(0, 2) : others
  if (!telemetry || shown.length === 0) return null
  return (
    <ul className={compact ? 'chips compact' : 'chips'} aria-label={phone.tripChecks}>
      {shown.map((check) => {
        let words: string
        let icon: ReactNode
        // Compact (driving): a small round pill, the icon and a figure at most; its words for a screen reader.
        let figure: string | null
        if (check.kind === 'rest') {
          words =
            check.left === 0
              ? compact
                ? phone.restNowShort
                : phone.restOverdueChip
              : (compact ? phone.restShort : phone.restBeforeArrival)(phone.span(check.left))
          figure = check.left === 0 ? null : phone.span(check.left)
          icon = <RestIcon />
        } else {
          const range = fuelRangeText(check.rangeKm, text.decimal, mph) ?? ''
          words = compact ? phone.fuelShort(range) : phone.fuelStop(range)
          figure = range || null
          icon = <FuelIcon />
        }
        return compact ? (
          <li key={check.kind} className={`chip dot ${check.level}`} title={words} aria-label={words}>
            {icon}
            {figure && (
              <span className="chip-words" aria-hidden>
                {figure}
              </span>
            )}
          </li>
        ) : (
          <li key={check.kind} className={`chip ${check.level}`}>
            {icon}
            <span className="chip-words">{words}</span>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * The next fuel stop and the next place to rest, under the trip checks: along the route when there is one, else the
 * nearest in a straight line. Open, both; compact (driving), only a stop the fuel or rest ring says is due.
 */
function StopsAhead({ compact }: { compact: boolean }) {
  const text = useText()
  const phone = phoneStrings()
  const places = usePlaces()
  const scale = useMapScale()
  const from = useTruckAt()
  const onRoute = useLive((state) => state.route !== null)
  const ahead = useRouteAhead()
  const live = useLive(useShallow((state) => ({ telemetry: state.telemetry, truck: state.truck, mph: state.mph })))
  const { telemetry } = live
  const nearest = useMemo(() => nearestStops(onRoute ? null : places, from), [onRoute, places, from])
  if (!telemetry) return null
  const chips = stopChips({
    route: onRoute ? ahead : null,
    nearest: { ...nearest, from },
    fuelLevel: fuelRing(telemetry, live.truck, text.decimal, live.mph).level,
    restLevel: restRing(telemetry).level,
    scale,
    mph: live.mph,
    text,
  }).filter((chip) => !compact || chip.urgent)
  if (chips.length === 0) return null
  return (
    <ul className={compact ? 'chips stops-ahead compact' : 'chips stops-ahead'} aria-label={phone.stopsAhead}>
      {chips.map((chip) => {
        const words = (
          chip.kind === 'fuel'
            ? chip.onRoute
              ? phone.nextFuel
              : phone.nearestFuel
            : chip.onRoute
              ? phone.nextRest
              : phone.nearestRest
        )(chip.distance)
        return (
          <li key={chip.kind}>
            {compact ? (
              <button
                type="button"
                className={chip.urgent ? 'chip dot stop-chip warn' : 'chip dot stop-chip'}
                onClick={() => openSearch(chip.place)}
                title={`${words} · ${chip.name}`}
                aria-label={`${words} · ${chip.name}`}
              >
                {chip.kind === 'fuel' ? <FuelIcon /> : <RestIcon />}
                <span className="chip-words" aria-hidden>
                  {chip.distance}
                </span>
              </button>
            ) : (
              <button
                type="button"
                className={chip.urgent ? 'chip stop-chip warn' : 'chip stop-chip'}
                onClick={() => openSearch(chip.place)}
              >
                {chip.kind === 'fuel' ? <FuelIcon /> : <RestIcon />}
                <span className="stop-words">
                  {words}
                  <span className="stop-name">{chip.name}</span>
                </span>
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Landscape on a phone (phone.css): the trip in a column beside the map, all of it, scrolling. */
const SIDE_QUERY = '(orientation: landscape) and (max-height: 600px)'

function subscribeSide(listener: () => void): () => void {
  const query = matchMedia(SIDE_QUERY)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

function inSideColumn(): boolean {
  return matchMedia(SIDE_QUERY).matches
}

/** Whether the sheet shows all of the trip (open, or in the side column). */
function useSheetFull(): boolean {
  const open = useSheet((state) => state.open)
  const side = useSyncExternalStore(subscribeSide, inSideColumn)
  return open || side
}

/** Keeps the map's truck clear of the sheet (liveMap's inset), and the truck on the plain ground with it
 * (`--sheet-cover`), as the sheet opens, closes, or the screen turns. */
function useSheetCover(sheet: RefObject<HTMLElement | null>, shown: boolean) {
  useLayoutEffect(() => {
    const element = sheet.current
    const drive = element?.closest<HTMLElement>('.drive')
    if (!element || !drive) return
    const measure = () => {
      const ground = drive.querySelector('.drive-map, .drive-ground') ?? drive
      const cover = Math.round(sheetCover(ground.getBoundingClientRect(), element.getBoundingClientRect()))
      setLiveMapInset(cover)
      drive.style.setProperty('--sheet-cover', `${cover}px`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(drive)
    return () => {
      observer.disconnect()
      setLiveMapInset(0)
      drive.style.removeProperty('--sheet-cover')
    }
  }, [sheet, shown])
}

/**
 * The trip, in two states (sheet.ts). Compact while driving: the arrival (the phone's clock and the game's) and the
 * on-time box, the four gauges under it, and the trip's and the stops' chips when they have something to say. Open: the
 * game's clock and the phone's besides, where the job goes, and the switches. In landscape, all of it in the side
 * column. Without a route, a quiet word in the arrival's place.
 */
function TripSheet({ data, appearance }: { data: MapData | null; appearance: Appearance }) {
  const text = useText()
  const phone = phoneStrings()
  const hours24 = useCabin((state) => state.hours24)
  const demo = usePhone((state) => state.demo)
  const open = useSheet((state) => state.open)
  const side = useSyncExternalStore(subscribeSide, inSideColumn)
  const full = open || side
  const musicOpen = useMusicRow((state) => state.open)
  const element = useRef<HTMLElement>(null)
  const down = useRef<{ x: number; y: number } | null>(null)
  const live = useLive(
    useShallow((state) => ({
      telemetry: state.telemetry,
      route: state.route,
      routeStops: state.routeStops,
      routeNext: state.routeNext,
      clockShift: state.clockShift,
      mph: state.mph,
      job: state.job,
    })),
  )
  const { telemetry, route, mph, job, clockShift } = live
  useSheetCover(element, telemetry !== null)
  if (!telemetry) return null
  const clock = { hours24, period: text.timeOfDay }
  const trip = tripOf(telemetry, route, live.routeStops, live.routeNext, clockShift, mph, text, clock)
  const end = route?.nodes.at(-1)?.position ?? null
  const destination = destinationView(job, end, telemetry, data?.labels ?? [], text, clockShift, clock, mph)
  // A swipe up opens it, down closes it (as well as the handle: a swipe is never the only way).
  const swipe = side
    ? {}
    : {
        onPointerDown: (event: PointerEvent) => {
          down.current = { x: event.clientX, y: event.clientY }
        },
        onPointerUp: (event: PointerEvent) => {
          const from = down.current
          down.current = null
          const intent = from ? swipeOf(event.clientX - from.x, event.clientY - from.y) : null
          if (intent) setSheetOpen(intent === 'open')
        },
      }
  return (
    <section
      ref={element}
      className={full ? 'sheet open' : 'sheet compact'}
      aria-label={trip ? undefined : phone.noRoute}
      {...swipe}
    >
      {!side && (
        <button
          type="button"
          className="sheet-handle"
          aria-expanded={open}
          aria-label={phone.sheetHandle}
          onClick={() => setSheetOpen(!open)}
        >
          <span className="sheet-grab" aria-hidden />
        </button>
      )}
      {trip ? (
        <TripSummary trip={trip} telemetry={telemetry} job={job} clockShift={clockShift} />
      ) : (
        <p className="sheet-quiet">{phone.noRoute}</p>
      )}
      {!full && destination && (
        // Compact, where the trip goes on one line (the kicker: pick up, deliver, or the place the route ends), and the
        // next of the player's own stops when one is ahead (owner 2026-11-27).
        <p className={destination.late ? 'dest-line late' : 'dest-line'}>
          <FlagIcon />
          <span className="dest-line-kicker">{destination.kicker}</span>
          <span className="dest-line-title">
            {destination.subtitle ? `${destination.title} · ${destination.subtitle}` : destination.title}
          </span>
          {trip?.nextStop && <span className="dest-line-stop">{trip.nextStop}</span>}
        </p>
      )}
      {full && (
        <div className="clocks">
          <GameClock minutes={cabClock(telemetry, clockShift)} />
          <RealClock />
        </div>
      )}
      <Gauges />
      {full ? (
        <>
          <TripChips compact={false} />
          <StopsAhead compact={false} />
        </>
      ) : (
        // Driving: the warnings as small round pills, all in one line (owner 2026-11-27: not stacked down).
        <div className="alert-row">
          <TripChips compact />
          <StopsAhead compact />
        </div>
      )}
      {!full && musicOpen && <MusicRow />}
      {full && destination && (
        <div className={destination.late ? 'dest late' : 'dest'}>
          <span className="dest-kicker">{destination.kicker}</span>
          <span className="dest-title">{destination.title}</span>
          <span className="dest-detail">
            {destination.subtitle ? `${destination.subtitle} · ${destination.detail}` : destination.detail}
          </span>
        </div>
      )}
      {full && <MusicRow />}
      {full && demo && (
        <div className="chips">
          <span className="chip chip-demo">{phone.demo}</span>
        </div>
      )}
      {full && <NoVoiceNote />}
      {full && <KeepScreenOnSwitch />}
      {full && <BeepSwitch />}
      {full && appearance === 'dark' && <BlackNightSwitch />}
      {full && <TruckScreenButton />}
      {full && <ThemeSwitch />}
      {full && <MapLookSwitch />}
    </section>
  )
}

/** "Black night theme": the night theme in true black, for an OLED screen; off unless the player turns it on. Only
 * at night, the only time it changes anything. */
function BlackNightSwitch() {
  const phone = phoneStrings()
  const on = useBlackNight((state) => state.on)
  return (
    <button type="button" role="switch" aria-checked={on} className="switch-row" onClick={() => setBlackNight(!on)}>
      <span>{phone.blackNight}</span>
      <span className="switch" aria-hidden />
    </button>
  )
}

/** Opens the truck screen itself over the map (TruckScreen.tsx). */
function TruckScreenButton() {
  const phone = phoneStrings()
  return (
    <button type="button" className="switch-row truck-screen-open" onClick={openTruckScreen}>
      <span>{phone.truckScreen}</span>
      <span aria-hidden>›</span>
    </button>
  )
}

/** The theme: Auto (as the truck, like the cab's), Day or Night, kept in this browser (theme.ts). */
function ThemeSwitch() {
  const phone = phoneStrings()
  const mode = useThemeChoice((state) => state.mode)
  const choices = [
    ['auto', phone.themeAuto],
    ['light', phone.themeDay],
    ['dark', phone.themeNight],
  ] as const
  return (
    <div className="look-row">
      <div role="radiogroup" aria-label={phone.theme} className="look-choice">
        {choices.map(([value, name]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={mode === value}
            onClick={() => setThemeChoice(value)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  )
}

/** The map's colours (Road or Classic) and its look while driving (Clean or Detailed): two small choices, kept in this
 * browser (mapLook.ts). */
function MapLookSwitch() {
  const phone = phoneStrings()
  const { colours, look } = useMapLook()
  return (
    <div className="look-row">
      <div role="radiogroup" aria-label={phone.mapColours} className="look-choice">
        <button type="button" role="radio" aria-checked={colours === 'road'} onClick={() => setMapColours('road')}>
          {phone.mapColoursRoad}
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={colours === 'classic'}
          onClick={() => setMapColours('classic')}
        >
          {phone.mapColoursClassic}
        </button>
      </div>
      <div role="radiogroup" aria-label={phone.mapLook} className="look-choice">
        <button type="button" role="radio" aria-checked={look === 'clean'} onClick={() => setDriveLook('clean')}>
          {phone.mapLookClean}
        </button>
        <button type="button" role="radio" aria-checked={look === 'detailed'} onClick={() => setDriveLook('detailed')}>
          {phone.mapLookDetailed}
        </button>
      </div>
    </div>
  )
}

/** "Keep screen on", on unless the player turns it off (kept in this browser). */
function KeepScreenOnSwitch() {
  const phone = phoneStrings()
  const wanted = useKeepAwake((state) => state.wanted)
  return (
    <button
      type="button"
      role="switch"
      aria-checked={wanted}
      className="switch-row"
      onClick={() => setKeepScreenOn(!wanted)}
    >
      <span>{phone.keepScreenOn}</span>
      <span className="switch" aria-hidden />
    </button>
  )
}

/** A quiet line when the voice is on but this phone has no voice for the game's language (speech.ts). */
function NoVoiceNote() {
  const phone = phoneStrings()
  const missing = useSpeech((state) => state.noVoice)
  const on = useSoundSettings((state) => state.voice)
  return on && missing ? <p className="sheet-quiet">{phone.noVoice}</p> : null
}

/** "Over-limit beep": off unless the player turns it on (soundSettings.ts), kept in this browser. */
function BeepSwitch() {
  const phone = phoneStrings()
  const on = useSoundSettings((state) => state.beep)
  return (
    <button type="button" role="switch" aria-checked={on} className="switch-row" onClick={() => setBeep(!on)}>
      <span>{phone.overBeep}</span>
      <span className="switch" aria-hidden />
    </button>
  )
}

/**
 * Beeps while the truck is over the limit (overspeed.ts decides), when the player has the beep on. Listens to the
 * live store directly: the telemetry comes 20 times a second and nothing on screen needs to re-render for it. Not
 * while the game is paused, and its clock starts again after.
 */
function useOverspeedBeep(): void {
  const on = useSoundSettings((state) => state.beep)
  useEffect(() => {
    if (!on) return
    let state = QUIET
    return useLive.subscribe((live) => {
      const speeds = live.telemetry && !live.telemetry.paused ? speedsOf(live.telemetry, live.mph) : null
      if (!speeds) {
        state = QUIET
        return
      }
      const step = overspeedStep(state, speeds.speed, speeds.limit, performance.now())
      state = step.state
      if (step.beep) playBeep()
    })
  }, [on])
}

/** Asks for the tap sound needs (a reload leaves it locked), while the voice or the beep is on and the page has had no
 * tap yet; not on top of the keep-awake chip's own ask, which a tap answers too. */
function SoundChip() {
  const phone = phoneStrings()
  const wanted = useSoundSettings((state) => state.voice || state.beep)
  const unlocked = useAudio((state) => state.unlocked)
  const awakeAsks = useKeepAwake((state) => state.wanted && state.needsTap && state.keptBy === null)
  const link = usePhone((state) => state.link)
  const playing = useLive((state) => state.telemetry !== null)
  if (!wanted || unlocked || awakeAsks || link !== 'live' || !playing) return null
  return (
    <button type="button" className="awake-chip" onClick={unlockAudio}>
      <VolumeIcon />
      {phone.tapForSound}
    </button>
  )
}

/** Asks for the tap a video needs to keep the screen on (wakeLock.ts), until the player has touched the page. */
function AwakeChip() {
  const phone = phoneStrings()
  const needsTap = useKeepAwake((state) => state.wanted && state.needsTap && state.keptBy === null)
  const link = usePhone((state) => state.link)
  const playing = useLive((state) => state.telemetry !== null)
  if (!needsTap || link !== 'live' || !playing) return null
  return (
    <button type="button" className="awake-chip" onClick={armKeepAwake}>
      <svg className="icon" viewBox="0 0 20 20" aria-hidden>
        <path d="M10 2.5 V4.5 M10 15.5 V17.5 M2.5 10 H4.5 M15.5 10 H17.5 M4.7 4.7 L6.1 6.1 M13.9 13.9 L15.3 15.3 M4.7 15.3 L6.1 13.9 M13.9 6.1 L15.3 4.7" />
        <circle cx="10" cy="10" r="3.2" />
      </svg>
      {phone.tapToKeepOn}
    </button>
  )
}

/** The link to the PC lost for now (the map stays as it was), or the PC with no map built. */
function LinkBanner({ noMap }: { noMap: boolean }) {
  const text = phoneStrings()
  const link = usePhone((state) => state.link)
  const playing = useLive((state) => state.telemetry !== null)
  const demo = usePhone((state) => state.demo)
  const everLive = usePhone((state) => state.everLive)
  const reconnecting = link === 'reconnecting' && everLive
  const quiet = link === 'live' && noMap && playing && !demo
  // Always there (empty when there's nothing to say), so a screen reader hears it as it changes.
  return (
    <div role="status" className={reconnecting ? 'banner' : quiet ? 'banner quiet' : undefined}>
      {reconnecting && (
        <>
          <span className="spinner" aria-hidden />
          {text.reconnecting}
        </>
      )}
      {!reconnecting && quiet && text.noMap}
    </div>
  )
}

/** Over everything while there's nothing to drive by: the stream opening, too many phones, the game not running (or
 * not driving yet), or a map Cab Deck doesn't allow. */
function Waiting({ hvtMessage }: { hvtMessage: string | null }) {
  const text = phoneStrings()
  const link = usePhone((state) => state.link)
  const demo = usePhone((state) => state.demo)
  const gameRunning = usePhone((state) => state.gameRunning)
  const everLive = usePhone((state) => state.everLive)
  const playing = useLive((state) => state.telemetry !== null)
  let title: string | null = null
  let lead: string | null = null
  if (link === 'connecting') title = text.connecting
  else if (link === 'reconnecting' && !everLive) {
    // Never reached since the page loaded: nothing to keep showing behind a banner.
    title = text.reconnecting
    lead = text.unreachable
  } else if (link === 'full') title = text.tooManyPhones
  else if (hvtMessage) title = hvtMessage
  else if (link === 'live' && (gameRunning === false || !playing)) {
    title = text.waitingTitle
    lead = text.waitingLead
  }
  if (!title) return null
  return (
    <div className="waiting">
      <div className="waiting-card" role="status">
        {(link === 'connecting' || link === 'reconnecting') && <span className="spinner big" aria-hidden />}
        <h2>{title}</h2>
        {lead && <p>{lead}</p>}
        {!demo && (
          <button type="button" className="link-button" onClick={forget}>
            {text.forget}
          </button>
        )}
      </div>
    </div>
  )
}
