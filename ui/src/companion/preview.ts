import type { GameCheck, GameInfo, InstallReport, SetupState } from './setup'
import type { Customizations } from '../shared/customize'
import { DEFAULT_CONTROLS } from '../shared/controls'
import type { Added } from './customize'
import type { Offer } from './update'
import type { HostStatus, MapStatus, PhoneStatus } from './useHostStatus'
import type { Settings } from './useSettings'

/**
 * The companion opened in a plain browser (bridge.ts): the app's answers, made up, so its pages can be
 * developed and checked without the app or the game. What it shows is set in the address:
 *
 * - `?onboarding`: the first run, from its start.
 * - `?ats`: American Truck Simulator installed too (both games set up, or found by the onboarding); `?ats=found`:
 *   found, ETS2 alone set up (as one who had Cab Deck before ATS was supported).
 * - `?game=off|on|live|unsupported`: the game not running, running (the cab not on the screen), the screen live, or
 *   the player in a truck Cab Deck doesn't show in.
 * - `?map=building|ready|waiting|stopped|memory|failed`: the map's state (`building` runs to `ready`; `stopped`: its
 *   preparation ended by the game starting).
 * - `?update`: an update found (its sheet offers it; installing it downloads, then stays installing).
 * - `?custom`: some wallpapers and an icon set of the player's (adding gives more, with a file left out).
 * - `?leftOut`: the played profile's map made without a map mod it couldn't read.
 * - `?elevated`: the game run as administrator (Cab Deck can't read its route, guidance or weather).
 * - `?updated` (or `?updated=admin`): Cab Deck updated since it was set up: the new plugin goes into the game
 *   once it's closed (with `admin`, Windows' permission is asked for first).
 *
 * - `?slim=<state>`: the slim window (slim/SlimApp.tsx) in one of its states: `none` (no game found), `missing` (found,
 *   the plugin not in), `update` (an older plugin in), `installing` (an install that takes a while), `admin` (Windows'
 *   permission needed, then it goes in), `failed` (this copy's plugin missing), `inuse` (the plugin file in use),
 *   `modError` (the plugin goes in, the truck screen's mod can't be built), `modProblem` (the check says the screen mod
 *   can't be built for this game), `outdated` (the plugin current, Cab Deck updated since: the screen mod isn't),
 *   `running` (the plugin not in, the game open), `unusable` (the game's check fails), `building` (the map at 40%),
 *   `waiting` (the map waiting for the game to close), `memory`, `mapFailed`, `ready` (the link, the code, a phone),
 *   `two` (both games, ready), `phoneError` (the phone server didn't start), `noNetwork` (no home network found),
 *   `firewall` (ready, with Windows Firewall not letting phones in: the note and its button), `tailscale` (ready, the
 *   PC on Tailscale: the "Away" tab) and `tailscaleFirewall` (the same, with no Windows Firewall rule for Tailscale).
 *
 * Nothing here is ever in the app.
 */
const query = new URLSearchParams(location.search)
const slim = query.get('slim')
/** The slim states before the plugin is in a game: nothing set up yet. */
const SLIM_UNINSTALLED = [
  'none',
  'missing',
  'installing',
  'admin',
  'failed',
  'inuse',
  'modError',
  'modProblem',
  'running',
  'unusable',
]
const slimFresh = slim !== null && SLIM_UNINSTALLED.includes(slim)
const gameState =
  query.get('game') ??
  (slim === null
    ? 'live'
    : ['running', 'waiting', 'ready', 'two', 'firewall', 'tailscale', 'tailscaleFirewall'].includes(slim)
      ? 'on'
      : 'off')
/** The plugin in the game (the slim preview's check says so; an install puts it in). */
let pluginIn = !slimFresh && slim !== 'update'

const GAME: GameInfo = {
  kind: 'ets2',
  dir: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Euro Truck Simulator 2',
  foundBy: 'steam',
  version: '1.61.1.9',
  tested: true,
  dlcs: 34,
}

const ATS: GameInfo = {
  kind: 'ats',
  dir: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\American Truck Simulator',
  foundBy: 'steam',
  version: '1.61.3.18',
  tested: false,
  dlcs: 51,
}
const GAMES = slim === 'none' ? [] : query.has('ats') || slim === 'two' ? [GAME, ATS] : [GAME]

// A first run has no game set up until the onboarding installs into it.
const fresh = query.has('onboarding') || slimFresh
const setup: SetupState = {
  finished: !fresh,
  game: fresh ? null : GAME,
  games: fresh ? [] : query.get('ats') === 'found' ? [GAME] : GAMES,
  found: GAMES,
  updated: query.has('updated') || slim === 'outdated',
  outdated: (query.has('updated') || slim === 'outdated') && !query.has('onboarding') ? [GAME] : [],
  gameRunning: gameState !== 'off',
  language: query.get('lang'),
}

const UPDATE: Offer | null = query.has('update')
  ? {
      version: '1.1.0',
      notes: [
        '- Song lyrics on the Now Playing screen.',
        '- The map follows the route around roundabouts.',
        '- **Fixed:** YouTube Music skipping the first song.',
      ].join('\n'),
      date: '2026-11-02',
    }
  : null

let settings: Settings = {
  interaction: { sensitivity: 1.4 },
  controls: DEFAULT_CONTROLS,
  screen: { truckStrip: 'auto' },
  look: { wallpaper: null, iconSet: null, iconStyle: 'auto' },
  graphics: { gpu: null },
  sound: { equalizer: { bass: 0, mid: 0, treble: 0 }, custom: false, coach: 'driver' },
  map: { buildings: true, roads: true, fast: false, colours: 'road', look: 'detailed' },
  language: null,
  phone: { secure: false, screen: false },
}

// The player's own, made up from Cab Deck's files (the preview's address: `FILES_BASE` is `/` here).
const custom: Customizations = query.has('custom')
  ? {
      wallpapers: [{ id: 'custom:Logo', name: 'Logo', dark: 'cabdeck.png', light: 'cabdeck.png' }],
      iconSets: [
        {
          name: 'Sample icons',
          icons: {
            spotify: { light: 'icons/cabdeck/spotify.dark.svg', dark: 'icons/cabdeck/spotify.dark.svg' },
            youtube: { light: null, dark: 'icons/cabdeck/youtube.light.svg' },
          },
        },
      ],
    }
  : { wallpapers: [], iconSets: [] }

const accounts = {
  youtube: true as boolean | null,
  spotify: false as boolean | null,
  appleMusic: false as boolean | null,
  signingIn: '',
}

function startingMap(): MapStatus {
  if (slimFresh && !query.has('map')) return { state: 'noGame' }
  switch (query.get('map') ?? slimMap()) {
    case 'building':
      return { state: 'building', done: 0.05, stage: 'reading' }
    case 'building40':
      return { state: 'building', done: 0.4, stage: 'drawing' }
    case 'waiting':
      return { state: 'waitingForGame' }
    case 'stopped':
      return { state: 'waitingForGame', stopped: true }
    case 'memory':
      return { state: 'waitingForMemory', needed: 3_500_000_000, free: 2_140_000_000 }
    case 'failed':
      return {
        state: 'failed',
        error: 'The map couldn’t be read: def/world/road_look.sii is missing.',
        outOfMemory: false,
      }
    default:
      return { state: 'ready' }
  }
}
/** The map in the slim states (`?map` speaks for itself). */
function slimMap(): string | null {
  switch (slim) {
    case 'building':
      return 'building40'
    case 'waiting':
    case 'memory':
      return slim
    case 'mapFailed':
      return 'failed'
    default:
      return null
  }
}
let map = startingMap()

/** The phone server, as the slim states have it. */
function phone(): PhoneStatus {
  if (slim === 'phoneError') {
    return {
      secureUrl: null,
      secureError: null,
      url: null,
      tailscaleUrl: null,
      code: '',
      clients: 0,
      error: 'Couldn’t listen on port 8765: another program is using it.',
      firewall: 'unknown',
    }
  }
  return {
    url: slim === 'noNetwork' ? null : 'http://192.168.0.113:8765',
    tailscaleUrl: slim === 'tailscale' || slim === 'tailscaleFirewall' ? 'http://100.101.102.103:8765' : null,
    tailscaleFirewall: slim === 'tailscale' ? 'open' : slim === 'tailscaleFirewall' ? 'noRule' : undefined,
    secureUrl: null,
    secureError: null,
    code: '482913',
    clients: slim === 'ready' || slim === 'two' ? 1 : 0,
    error: null,
    firewall: slim === 'firewall' ? 'noRule' : 'open',
  }
}
let cabdeckOpen: boolean | null = gameState === 'live' ? true : null

/** A laptop's two graphics cards, the fast one first. */
const ADAPTERS = [
  { id: '10de:2860:00000000:161', name: 'NVIDIA GeForce RTX 4070 Laptop GPU' },
  { id: '8086:a7a0:00000000:4', name: 'Intel(R) Iris(R) Xe Graphics' },
]

function status(): HostStatus {
  const live = gameState === 'live'
  return {
    webviewVersion: '141.0.3537.71',
    adapter: gameState === 'off' ? null : ADAPTERS[0].name,
    // The one chosen, or Cab Deck's pick: the game's.
    cabAdapter: (ADAPTERS.find((adapter) => adapter.id === settings.graphics.gpu) ?? ADAPTERS[0]).name,
    gameAdapter: gameState === 'off' ? null : ADAPTERS[0].name,
    adapters: ADAPTERS,
    framesPerSecond: live ? 58 + Math.round(Math.random() * 3) : 0,
    droppedTotal: live ? 3 : 0,
    gameConnected: gameState !== 'off',
    game: gameState === 'off' ? null : 'ets2',
    screenDrawing: live,
    // `?game=unsupported`: in a truck Cab Deck doesn't show in.
    truckSupported: gameState === 'unsupported' ? false : live ? true : null,
    // `?coach=26`: in a coach whose passengers' set plays through 26 speakers.
    coachSpeakers: live && query.has('coach') ? Number(query.get('coach')) : null,
    gameElevated: gameState !== 'off' && query.has('elevated'),
    cabdeckOpen: live ? cabdeckOpen : null,
    youtubeSignedIn: accounts.youtube,
    youtubeSigningIn: accounts.signingIn === 'youtube',
    spotifySignedIn: accounts.spotify,
    spotifySigningIn: accounts.signingIn === 'spotify',
    appleMusicSignedIn: accounts.appleMusic,
    appleMusicSigningIn: accounts.signingIn === 'appleMusic',
    map,
    mapFolder: null,
    mapBuilt: map.state === 'ready' ? Math.floor(Date.now() / 1000) - 3 * 86_400 : null,
    // The played profile's map, then the other profile's: made after it, or waiting its turn.
    profileMaps:
      map.state === 'noGame'
        ? []
        : [
            {
              game: 'ets2',
              dir: 'profiles/57657374',
              folder: 'europe-cbf29ce484222325',
              status: map,
              leftOut: map.state === 'ready' && query.has('leftOut') ? ['Crni Kal 1.61'] : undefined,
            },
            {
              game: 'ets2',
              dir: 'profiles/54657374',
              folder: 'europe-6350e2ab6a0e4959',
              // `?others=ready`: made too (Prepare Maps Again then offers both to pick from).
              status:
                map.state === 'ready'
                  ? (query.get('others') ?? (slim === null ? null : 'ready')) === 'ready'
                    ? map
                    : { state: 'building', done: 0.4, stage: 'drawing' }
                  : { state: 'queued' },
            },
          ],
    error: null,
    phone: phone(),
  }
}

const listeners = new Map<string, Set<(payload: unknown) => void>>()
const emit = (event: string, payload: unknown) => listeners.get(event)?.forEach((handler) => handler(payload))

// The status, about once a second, as the app sends it; a map being built goes on.
const STAGES = ['reading', 'drawing', 'tiles', 'saving'] as const
const ENDS = [0.15, 0.6, 0.95, 1]
setInterval(() => {
  if (map.state === 'building') {
    const done = Math.min(1, map.done + 0.012)
    const stage = STAGES[ENDS.findIndex((end) => done < end)] ?? 'saving'
    map = done >= 1 ? { state: 'ready' } : { state: 'building', done, stage }
  }
  emit('host-status', status())
}, 1000)

export function subscribe(event: string, handler: (payload: unknown) => void): () => void {
  const set = listeners.get(event) ?? new Set()
  set.add(handler)
  listeners.set(event, set)
  if (event === 'host-status') setTimeout(() => handler(status()), 50)
  return () => set.delete(handler)
}

function setLook(change: Partial<Settings['look']>) {
  settings = { ...settings, look: { ...settings.look, ...change } }
  emit('settings-changed', settings)
}

const later = <T>(value: T, ms = 300) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms))

/** A sign-in: Google's, Spotify's or Apple's window "open" a moment, then signed in. */
function signIn(service: 'youtube' | 'spotify' | 'appleMusic') {
  accounts.signingIn = service
  emit('host-status', status())
  setTimeout(() => {
    accounts[service] = true
    accounts.signingIn = ''
    emit('host-status', status())
  }, 2500)
}

const CHECK: GameCheck = {
  game: GAME,
  dlcs: 34,
  mapDlcs: ['Going East!', 'Scandinavia', 'Vive la France!', 'Italia', 'Beyond the Baltic Sea', 'Iberia'],
  profiles: [
    {
      name: 'Western',
      dir: 'profiles/57657374',
      map: 'europe',
      mapMods: ['ProMods 2.80'],
      unreadable: 0,
      hvtMap: false,
    },
    {
      name: 'Test drive',
      dir: 'profiles/54657374',
      map: 'europe',
      mapMods: [],
      unreadable: 0,
      hvtMap: false,
    },
  ],
  trucks: [
    { id: 'daf-xf-2021', name: 'DAF XF 2021', fit: 'ready', fromMod: false },
    { id: 'scania-smart-dash', name: 'Scania S and R - Smart Dash', fit: 'ready', fromMod: false },
    { id: 'iveco-sway', name: 'Iveco S-Way', fit: 'ready', fromMod: false },
    { id: 'renault-t-2024', name: 'Renault T (2024)', fit: 'ready', fromMod: false },
    { id: 'volvo-fh-2021', name: 'Volvo FH (2021)', fit: 'ready', fromMod: false },
    { id: 'volvo-fh-2024', name: 'Volvo FH (2024)', fit: 'ready', fromMod: false },
    { id: 'scania-touring', name: 'Scania Touring', fit: 'ready', fromMod: false },
    { id: 'man-lions-coach-2024', name: "MAN Lion's Coach (2024)", fit: 'ready', fromMod: false },
    { id: 'any-truck-tablet', name: 'Any truck – with the Cab Deck tablet', fit: 'ready', fromMod: false },
  ],
  modProblem: null,
  plugin: 'current',
  otherApps: [],
}

/** ATS's, as a check of it finds it (its trucks' screens not Cab Deck's yet). */
const ATS_CHECK: GameCheck = {
  ...CHECK,
  game: ATS,
  dlcs: 51,
  mapDlcs: ['Nevada', 'Arizona', 'New Mexico', 'Oregon', 'Montana'],
  profiles: [
    { name: 'The Western', dir: 'steam_profiles/546865', map: 'usa', mapMods: [], unreadable: 0, hvtMap: false },
  ],
  trucks: [
    { id: 'volvo-vnl-2025', name: 'Volvo VNL (2025)', fit: 'notYet', fromMod: false },
    { id: 'western-star-57x', name: 'Western Star 57X', fit: 'notYet', fromMod: false },
    { id: 'peterbilt-579', name: 'Peterbilt 579', fit: 'notInGame', fromMod: false },
    { id: 'any-truck-tablet', name: 'Any truck – with the Cab Deck tablet', fit: 'ready', fromMod: false },
  ],
}

/** Some keys' names as Windows gives them (the app asks it for every key's). */
function previewKeyName(key: number): string | null {
  if ((key >= 0x30 && key <= 0x39) || (key >= 0x41 && key <= 0x5a)) return String.fromCharCode(key)
  if (key >= 0x70 && key <= 0x87) return `F${key - 0x6f}`
  const named: Record<number, string> = {
    0x08: 'Backspace',
    0x09: 'Tab',
    0x0d: 'Enter',
    0x20: 'Space',
    0x21: 'Page Up',
    0x22: 'Page Down',
    0x23: 'End',
    0x24: 'Home',
    0x25: 'Left',
    0x26: 'Up',
    0x27: 'Right',
    0x28: 'Down',
    0x2d: 'Insert',
    0x2e: 'Delete',
    0xa0: 'Shift',
    0xa1: 'Right Shift',
    0xa2: 'Ctrl',
    0xa3: 'Right Ctrl',
    0xa4: 'Alt',
    0xa5: 'Right Alt',
  }
  if (key >= 0x60 && key <= 0x69) return `Num ${key - 0x60}`
  return named[key] ?? null
}

export function answer(command: string, args?: Record<string, unknown>): Promise<unknown> {
  switch (command) {
    case 'setup_state':
      return later(setup, 120)
    case 'allow_phones_firewall':
      return later(true, 1500)
    case 'game_running':
      return later(gameState !== 'off', 80)
    case 'check_game': {
      if (slim === 'unusable') return later(null, 900).then(() => Promise.reject('gameGone'))
      const found = String(args?.dir).includes('American') ? ATS_CHECK : CHECK
      const plugin = pluginIn ? 'current' : slim === 'update' ? 'different' : 'missing'
      const modProblem =
        slim === 'modProblem' && !pluginIn
          ? 'This version of the game has a change to its trucks’ screens (1.62.0.1) that Cab Deck can’t build from yet.'
          : null
      return later<GameCheck>({ ...found, plugin, modProblem }, 900)
    }
    case 'install_into_game': {
      console.info('install_into_game', args)
      const not = (plugin: InstallReport['plugin'], modError: string | null = null) =>
        later<InstallReport>({ plugin, modError, done: false }, 900)
      if (slim === null) {
        if (query.get('updated') === 'admin' && !args?.administrator) return not({ state: 'needsAdministrator' })
        setup.game = GAME
        setup.games = GAMES
        return later<InstallReport>({ plugin: { state: 'installed' }, modError: null, done: true }, 1600)
      }
      if (slim === 'modError') return not({ state: 'installed' }, 'modFailed')
      if (slim === 'admin' && !args?.administrator) return not({ state: 'needsAdministrator' })
      if (slim === 'failed') return not({ state: 'failed', error: 'noPlugin' })
      if (slim === 'inuse') return not({ state: 'inUse' })
      if (slim === 'heldby') return not({ state: 'heldBy', names: ['AMD External Events Utility'] })
      return later<InstallReport>(
        { plugin: { state: 'installed' }, modError: null, done: true },
        slim === 'installing' ? 30000 : 1600,
      ).then((report) => {
        pluginIn = true
        setup.game = GAME
        setup.games = GAMES
        // Cab Deck set up: the played profile's map starts.
        if (map.state === 'noGame') map = { state: 'building', done: 0, stage: 'reading' }
        return report
      })
    }
    case 'choose_game_folder':
      // `?slim=none`: the folder chosen is the game.
      return later<GameInfo | null>(slim === 'none' ? { ...GAME, foundBy: 'chosen' } : null)
    case 'finish_setup':
      setup.finished = true
      return later(undefined)
    case 'get_settings':
      return later(settings, 60)
    case 'key_name':
      return later(previewKeyName(Number(args?.key)))
    case 'update_settings':
      settings = args?.settings as Settings
      emit('settings-changed', settings)
      return later(settings, 60)
    case 'set_cabdeck_open':
      cabdeckOpen = Boolean(args?.open)
      return later(undefined, 200)
    case 'prepare_maps_again':
      console.info('prepare_maps_again', args)
      // The played profile's map made anew (the status's ticking carries it on).
      map = { state: 'building', done: 0, stage: 'reading' }
      return later(undefined, 300)
    case 'youtube_check':
    case 'spotify_check':
    case 'apple_music_check':
      return later(undefined)
    case 'youtube_sign_in':
      signIn('youtube')
      return later(undefined)
    case 'spotify_sign_in':
      signIn('spotify')
      return later(undefined)
    case 'apple_music_sign_in':
      signIn('appleMusic')
      return later(undefined)
    case 'app_log_place':
      return later('C:\\Users\\Player\\Documents\\CabDeck\\logs\\app.log')
    case 'youtube_sign_out':
      setTimeout(() => {
        accounts.youtube = false
        emit('host-status', status())
      }, 1200)
      return later(undefined)
    case 'spotify_sign_out':
      setTimeout(() => {
        accounts.spotify = false
        emit('host-status', status())
      }, 1200)
      return later(undefined)
    case 'apple_music_sign_out':
      setTimeout(() => {
        accounts.appleMusic = false
        emit('host-status', status())
      }, 1200)
      return later(undefined)
    case 'uninstall_from_game':
      return later(
        { plugin: { state: 'installed' }, modError: null, profilesChanged: 1, profilesFailed: 0, done: true },
        1400,
      )
    case 'remove_data':
      // The maps and the sign-ins going take a while: the red button turns meanwhile.
      return later(undefined, 2500)
    case 'leave_pc':
      // The app would quit: the preview starts over, at the onboarding.
      setTimeout(() => location.assign('/?onboarding'), 400)
      return later(undefined)
    case 'companion_ready':
      // The app's zoom check: the page's width and pixel ratio (the window is 900 wide there).
      console.info('companion_ready', args)
      return later(undefined, 0)
    case 'room_held':
      return later(undefined, 0)
    case 'customize_list':
      return later(structuredClone(custom), 150)
    case 'add_wallpapers': {
      // A folder or pictures: the same here.
      // The picker closes, then the files take a while.
      setTimeout(() => emit('customize-adding', null), 400)
      const name = `Sample ${custom.wallpapers.length + 1}`
      custom.wallpapers.push({ id: `custom:${name}`, name, dark: 'cabdeck.png', light: 'cabdeck.png' })
      return later<Added>({ added: [name], problems: [{ file: 'notes.txt', reason: 'notAnImage' }] }, 2400)
    }
    case 'add_icon_set': {
      setTimeout(() => emit('customize-adding', null), 400)
      const name = `Icons ${custom.iconSets.length + 1}`
      const music = 'icons/cabdeck/music.dark.svg'
      custom.iconSets.push({ name, icons: { music: { light: music, dark: music } } })
      return later<Added>({ added: [name], problems: [{ file: 'Spotify Logo.png', reason: 'unknownName' }] }, 2400)
    }
    case 'remove_wallpaper':
      custom.wallpapers = custom.wallpapers.filter((wallpaper) => wallpaper.id !== args?.id)
      if (settings.look.wallpaper === args?.id) setLook({ wallpaper: null })
      return later(undefined)
    case 'remove_icon_set':
      custom.iconSets = custom.iconSets.filter((set) => set.name !== args?.name)
      if (settings.look.iconSet === args?.name) setLook({ iconSet: null })
      return later(undefined)
    case 'update_offer':
      return later(UPDATE)
    case 'look_for_update':
      if (UPDATE) emit('update-found', UPDATE)
      return later({ feed: UPDATE !== null, offer: UPDATE }, 700)
    case 'open_releases':
      return later(undefined)
    case 'install_update': {
      const total = 48_000_000
      for (let step = 1; step <= 20; step++) {
        setTimeout(() => emit('update-progress', { done: (total * step) / 20, total }), step * 150)
      }
      // The app quits for the installer: nothing comes back.
      return new Promise(() => {})
    }
    default:
      return Promise.reject(new Error(`preview: no answer for ${command}`))
  }
}
