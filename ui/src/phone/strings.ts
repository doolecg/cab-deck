import type { GaugeLevel, Part } from '../shared/gauges'

/** The app's name as the player reads it (the page's title, the pairing screen, its hints, the keep-awake video's
 * title). Only what's shown: storage keys, files and classes keep `cabdeck` (a paired phone's token is kept under it). */
export const APP_NAME = 'Cab Deck'

/**
 * The phone page's own words, in one place to be translated later. English only for now.
 *
 * What the phone shares with the cab screen (the turns, "Then", "Now", arrival, minutes and hours, Delivery and
 * Pickup) comes from the cab's own words (cabin/state/strings), in the game's language as the host says it
 * (`mapBlock`), so those are translated already. These are only what the phone alone says: pairing, the link to
 * the PC, and its buttons.
 */
export interface PhoneStrings {
  /** The pairing screen. */
  pairTitle: string
  pairLead: string
  /** Where the code is: in the app's window on the PC. */
  pairWhere: string
  codeLabel: string
  pair: string
  pairing: string
  wrongCode: string
  tooManyTries: string
  unreachable: string
  badAnswer: string
  /** The link to the PC. */
  connecting: string
  reconnecting: string
  tooManyPhones: string
  /** No game, or no telemetry from it yet. */
  waitingTitle: string
  waitingLead: string
  /** No route in the game's GPS. */
  noRoute: string
  /** No map built for this profile yet. */
  noMap: string
  forget: string
  /** The map's buttons. */
  recentre: string
  northUp: string
  /** The button that shows the whole route ahead (pressed while it does). */
  overview: string
  /** The speed bubble's unit, and the limit sign's label for screen readers. */
  kmh: string
  mph: string
  speedLimit: (limit: number) => string
  /** The fuel chip: the range left. */
  /** The fuel gauge, for screen readers ("Fuel 64%, 620 km range"), and its word when the low-fuel light is on. */
  demo: string
  /** The trip sheet's arrival, for screen readers, and the turn card's name. */
  arrival: string
  nextTurn: string
  /** The lanes to use before the turn (1-based, left to right), for screen readers. */
  lanes: (lit: number[], count: number) => string
  /** The speed bubble, for screen readers. */
  speed: (speed: number, unit: string, over: boolean) => string
  /** Keeping the screen on: the trip sheet's switch, and the chip asking for the tap that starts it. */
  keepScreenOn: string
  tapToKeepOn: string
  /** The voice directions button (by its state), and the sheet's note when the phone has no voice for the language. */
  voiceOn: string
  voiceOff: string
  noVoice: string
  /** The beep when over the limit: the trip sheet's switch, and the chip asking for the tap sound needs. */
  overBeep: string
  tapForSound: string
  /** The night theme in true black (for OLED screens): the trip sheet's switch. */
  blackNight: string
  /** The map's colours and its look while driving: the trip sheet's two choices. */
  /** The truck screen itself on the phone (TruckScreen.tsx): its button, the way back, what it says when the PC's
   * switch is off, before the first frame, and in the demo. */
  truckScreen: string
  backToMap: string
  truckScreenOff: string
  truckScreenWaiting: string
  truckScreenDemo: string
  /** The trip sheet's day or night choice (theme.ts). */
  theme: string
  themeAuto: string
  themeDay: string
  themeNight: string
  mapColours: string
  mapColoursRoad: string
  mapColoursClassic: string
  mapLook: string
  mapLookClean: string
  mapLookDetailed: string
  /** The trip sheet's handle, opening it to all of the trip, or closing it back to the arrival and the rings. */
  sheetHandle: string
  /** The two clocks: the game's (as the truck's clock reads) and the phone's own; the arrival's kicker says it's the
   * game's time too. */
  gameClock: string
  realClock: string
  /** The sheet's top: the phone's own clock at arrival (with the real minutes), the game's, and the delivery's deadline. */
  arrive: string
  arriveReal: (span: string) => string
  inGame: string
  onTime: string
  minutesLate: (span: string) => string
  pastDeadline: string
  dueOnly: (time: string) => string
  /** The music row: its button's name, what it says with nothing playing or a song with no title, and its controls. */
  music: string
  musicNothing: string
  musicUntitled: string
  musicPrevious: string
  musicPlay: string
  musicPause: string
  musicNext: string
  /** The four gauges' group, for screen readers. */
  gauges: string
  /** What a quiet ring shows in its middle (nothing known). */
  unknown: string
  /** The fuel ring: its name, and its name when low. */
  /** The fuel ring, for screen readers ("Fuel 64%, 620 km range"; "Fuel: tank size not known, 620 km range"). */
  fuelRing: (percent: number | null, range: string | null, level: GaugeLevel) => string
  /** The rest ring: its name, soon, now (overdue), what's under its time (left, overdue), and for screen readers. */
  restNow: string
  restRing: (left: number | null, overdue: number, level: GaugeLevel) => string
  /** The truck's health ring: its name, a part's name, under it when worn, and for screen readers. */
  healthRing: (percent: number | null, worst: Part | null, level: GaugeLevel) => string
  /** The cargo ring: its name, when damaged, with none on, the trailer's health under it, and for screen readers. */
  cargoRing: (percent: number | null, trailer: number | null, level: GaugeLevel) => string
  /** A coach's passengers ring, in the cargo ring's place: the game's data has no happiness, so it's Cab Deck's estimate
   * from how smoothly the coach is driven (`null`: none yet). */
  passengersRing: (percent: number | null, level: GaugeLevel) => string
  /** The trip checks under the arrival: the list's name, a span of in-game minutes ("1 h 18", "12 min"), and the chips. */
  tripChecks: string
  span: (minutes: number) => string
  dueSpare: (time: string, spare: string) => string
  restBeforeArrival: (left: string) => string
  restOverdueChip: string
  fuelStop: (range: string) => string
  /** The same checks shortened, for the compact sheet while driving: "Rest 8 h 59", "Rest now", "Fuel 495 km". */
  restShort: (left: string) => string
  restNowShort: string
  fuelShort: (range: string) => string
  /** The compact sheet's line under the arrival: where the trip goes ("To"), and the next of the player's stops. */
  headingTo: string
  /** The next stops under the trip checks: the list's name, and each chip (on the route, or straight-line nearest). */
  stopsAhead: string
  nextFuel: (distance: string) => string
  nextRest: (distance: string) => string
  nearestFuel: (distance: string) => string
  nearestRest: (distance: string) => string
  /** The search: its button, its close button, what shows while the game is asked, and why a change didn't get there. */
  search: string
  closeSearch: string
  settingRoute: string
  routeBusy: string
  routeTooMany: string
  routeUnreachable: string
  routeNotPaired: string
  startGameToRoute: string
}

/** In-game minutes in words ("1 hour 20 minutes"). */
function hoursMinutes(minutes: number): string {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60]
  const parts = [
    hours > 0 ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : '',
    rest > 0 || hours === 0 ? `${rest} ${rest === 1 ? 'minute' : 'minutes'}` : '',
  ]
  return parts.filter(Boolean).join(' ')
}

const PARTS_EN: Record<Part, string> = {
  engine: 'Engine',
  transmission: 'Gearbox',
  cabin: 'Cabin',
  chassis: 'Chassis',
  wheels: 'Wheels',
}

const ENGLISH: PhoneStrings = {
  pairTitle: `Connect to ${APP_NAME}`,
  pairLead: 'Enter the 6-digit code to use this phone as a sat-nav beside the game.',
  pairWhere: `The code is shown in the ${APP_NAME} window on your PC.`,
  codeLabel: 'Pairing code',
  pair: 'Connect',
  pairing: 'Connecting…',
  wrongCode: `That code is not right. Check the code in the ${APP_NAME} window and try again.`,
  tooManyTries: 'Too many tries. Wait a minute, then try again.',
  unreachable: `Cannot reach the PC. Check that ${APP_NAME} is running and that this phone is on the same Wi-Fi.`,
  badAnswer: `The PC gave an answer this page does not understand. Update ${APP_NAME} and try again.`,
  connecting: `Connecting to ${APP_NAME}…`,
  reconnecting: `Reconnecting to ${APP_NAME}…`,
  tooManyPhones: `Too many phones are connected to ${APP_NAME}. Close it on another phone.`,
  waitingTitle: 'Waiting for the game',
  waitingLead: 'Start Euro Truck Simulator 2 or American Truck Simulator on the PC and get in your truck.',
  noRoute: 'No route set in the game',
  noMap: `No map built yet. ${APP_NAME} builds it on the PC.`,
  forget: 'Disconnect this phone',
  recentre: 'Back to the truck',
  northUp: 'North up',
  overview: 'Whole route',
  kmh: 'km/h',
  mph: 'mph',
  speedLimit: (limit) => `Speed limit ${limit}`,
  demo: 'Demo drive',
  arrival: 'Arrival',
  nextTurn: 'Next turn',
  lanes: (lit, count) => {
    const list = lit.length > 1 ? `${lit.slice(0, -1).join(', ')} and ${lit[lit.length - 1]}` : `${lit[0]}`
    return `Use ${lit.length > 1 ? 'lanes' : 'lane'} ${list} of ${count}`
  },
  speed: (speed, unit, over) => `Speed ${speed} ${unit}${over ? ', over the limit' : ''}`,
  keepScreenOn: 'Keep screen on',
  tapToKeepOn: 'Tap to keep screen on',
  voiceOn: 'Voice directions on',
  voiceOff: 'Voice directions off',
  noVoice: "This phone has no voice for the game's language",
  overBeep: 'Over-limit beep',
  tapForSound: 'Tap to turn sound on',
  blackNight: 'Black night theme',
  truckScreen: 'Truck screen',
  backToMap: 'Map',
  truckScreenOff:
    'The truck screen is off for phones. To see it here, turn on “Show the truck screen on paired phones” in Cab Deck on the PC.',
  truckScreenWaiting: 'Waiting for the truck screen…',
  truckScreenDemo: 'In the demo there is no PC: paired with one, its truck screen shows here and takes your taps.',
  theme: 'Theme',
  themeAuto: 'Auto',
  themeDay: 'Day',
  themeNight: 'Night',
  mapColours: 'Map colours',
  mapColoursRoad: 'Road',
  mapColoursClassic: 'Classic',
  mapLook: 'Map look',
  mapLookClean: 'Clean',
  mapLookDetailed: 'Detailed',
  sheetHandle: 'Trip details',
  gameClock: 'Game',
  realClock: 'Real',
  arrive: 'Arrive',
  arriveReal: (span) => `your time · ${span}`,
  inGame: 'In game',
  onTime: 'On time',
  minutesLate: (span) => `${span} late`,
  pastDeadline: 'Past the deadline',
  dueOnly: (time) => `Due ${time}`,
  music: 'Music',
  musicNothing: 'Nothing playing',
  musicUntitled: 'Untitled',
  musicPrevious: 'Previous song',
  musicPlay: 'Play',
  musicPause: 'Pause',
  musicNext: 'Next song',
  gauges: 'Truck and cargo',
  unknown: '—',
  fuelRing: (percent, range, level) =>
    `Fuel: ${percent === null ? 'tank size not known' : `${percent}%`}${range ? `, ${range} range` : ''}${
      level === 'bad' ? ', low' : level === 'warn' ? ', getting low' : ''
    }`,
  restNow: 'Rest now',
  restRing: (left, overdue, level) => {
    if (left === null) return 'Rest: not known'
    if (left === 0) return overdue > 0 ? `Rest: overdue by ${hoursMinutes(overdue)}, rest now` : 'Rest: rest now'
    return `Rest: ${hoursMinutes(left)} left${level === 'bad' ? ', very low' : level === 'warn' ? ', low' : ''}`
  },
  healthRing: (percent, worst, level) =>
    percent === null
      ? 'Truck health: not known'
      : `Truck health: ${percent}%${worst ? `, worst part ${PARTS_EN[worst].toLowerCase()}` : ''}${
          level === 'bad' ? ', needs repair' : level === 'warn' ? ', worn' : ''
        }`,
  cargoRing: (percent, trailer, level) =>
    percent === null
      ? 'Cargo: no cargo'
      : `Cargo: ${percent}% undamaged${level === 'bad' ? ', badly damaged' : level === 'warn' ? ', damaged' : ''}${
          trailer === null ? '' : `, trailer ${trailer}%`
        }`,
  passengersRing: (percent, level) =>
    percent === null
      ? 'Passengers: no estimate yet'
      : `Passengers: ${percent}% happy${level === 'bad' ? ', unhappy' : level === 'warn' ? ', uneasy' : ''} (Cab Deck's estimate from how smoothly you drive)`,
  tripChecks: 'Trip checks',
  span: (minutes) => {
    const whole = Math.max(0, Math.round(minutes))
    if (whole < 60) return `${whole} min`
    return whole % 60 === 0 ? `${whole / 60} h` : `${Math.floor(whole / 60)} h ${String(whole % 60).padStart(2, '0')}`
  },
  dueSpare: (time, spare) => `Due ${time} · ${spare} spare`,
  restBeforeArrival: (left) => `Rest in ${left} · before arrival`,
  restOverdueChip: 'Rest now · overdue',
  fuelStop: (range) => `Fuel stop needed · ${range} range`,
  restShort: (left) => `Rest due ${left}`,
  restNowShort: 'Rest now',
  fuelShort: (range) => `Fuel stop · ${range}`,
  headingTo: 'To',
  stopsAhead: 'Stops ahead',
  nextFuel: (distance) => `Fuel in ${distance}`,
  nextRest: (distance) => `Rest stop in ${distance}`,
  nearestFuel: (distance) => `Nearest fuel ${distance} away`,
  nearestRest: (distance) => `Nearest rest stop ${distance} away`,
  search: 'Search places',
  closeSearch: 'Close search',
  settingRoute: 'Setting the route in the game…',
  routeBusy: 'Another route change is still on its way',
  routeTooMany: 'Too many route changes. Wait a moment',
  routeUnreachable: 'Couldn’t reach the PC',
  routeNotPaired: 'This phone isn’t paired any more. Pair it again',
  startGameToRoute: 'Start the game to set a route',
}

/** The phone page's words. */
export function phoneStrings(): PhoneStrings {
  return ENGLISH
}
