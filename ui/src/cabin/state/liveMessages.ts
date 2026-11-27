import { hasTruck, type HostMessage, postToHost, toEqualizer } from '../../shared/host'
import type { TurnKind } from '../maps/guidance'
import { laneGuideOf } from '../maps/laneGuide'
import { steadyShifts } from '../maps/laneShift'
import { toDriveLook, toMapColours } from '../maps/mapLookTypes'
import { receiveMapFolder } from '../maps/mapData'
import { receiveDetours, receiveFollowed, receiveRouteAnswer, receiveRoutes } from '../maps/routeChange'
import { type Point, restLine, type RouteNode, routeSpans } from '../maps/route'
import { DEFAULT_WALLPAPER_ID } from '../wallpapers'
import { stopTransitions } from './launch'
import { isIconStyle, setIcons, useLooks } from './looks'
import { isScreenLayoutId } from './screen'
import { useCabin, useLive } from './store'

/**
 * The host's messages about the game, the truck, the route, the map and the settings: what the cab page and the
 * phone page both read. Kept apart from the cab's apps (hostMessages.ts) so the phone's page does not carry them.
 * Returns whether it took the message.
 */
export function receiveLiveMessage(message: HostMessage, now: () => number): boolean {
  switch (message.type) {
    case 'telemetry': {
      const previous = useLive.getState().telemetry
      useLive.setState({ telemetry: message.data })
      if (previous?.electricEnabled !== message.data.electricEnabled) {
        // The tablet isn't the truck's screen: no brand as it starts.
        const truckScreen = useLive.getState().screenLayout !== 'tablet'
        useCabin.getState().powerEvent({ type: 'electrics', on: message.data.electricEnabled, at: now(), truckScreen })
      }
      break
    }
    case 'truck':
      useLive.setState({ truck: hasTruck(message.data) ? message.data : null })
      break
    case 'job':
      useLive.setState({ job: message.data.active ? message.data : null })
      break
    case 'garages':
      useLive.setState({ ownedGarages: message.owned, headquarters: message.headquarters })
      break
    case 'routeAnswer':
      receiveRouteAnswer(message.id, message.answer)
      break
    case 'routes':
      receiveRoutes(message.id, message.routes)
      break
    case 'offeredWays': {
      const known = useLive.getState().offeredLines
      const lines = known?.id === message.id ? [...known.lines] : []
      const nodes = message.nodes.map(([x, z, fx, fz]): RouteNode => ({ position: [x, z], forward: [fx, fz] }))
      const paths = new Map(message.paths)
      lines[message.index] = restLine(routeSpans(nodes, paths, steadyShifts(new Map(message.shifts), paths)), -1)
      useLive.setState({ offeredLines: { id: message.id, lines } })
      break
    }
    case 'followed':
      receiveFollowed(message.id, message.follows, message.answer)
      break
    case 'detours':
      receiveDetours(message.id, message.seconds)
      break
    case 'mapBlock':
      useLive.setState({
        hvtMap: message.hvt ? { language: message.language } : null,
        gameLanguage: message.language,
      })
      break
    case 'timeZones':
      useLive.setState({ timeZones: message.on })
      break
    case 'units':
      if (message.mph !== null) useLive.setState({ mph: message.mph })
      break
    case 'route':
      useLive.setState({
        route:
          message.id === null || message.nodes === null
            ? null
            : {
                id: message.id,
                nodes: message.nodes.map(([x, z, fx, fz]) => ({ position: [x, z], forward: [fx, fz] })),
                distances: message.nodes.map((node) => node[4]),
                heights: message.nodes.map((node) => node[5]),
                paths: new Map(),
                maneuvers: [],
                shifts: new Map(),
                signals: [],
              },
        routeNext: 0,
        routeStops: [],
      })
      break
    case 'routeStops':
      if (useLive.getState().route?.id === message.id) useLive.setState({ routeStops: message.stops })
      break
    case 'routePaths': {
      const route = useLive.getState().route
      if (route?.id !== message.id) break
      const maneuvers = message.maneuvers.map(([node, turn, angle, exit, lanes]) => ({
        node,
        turn: turn as TurnKind,
        angle,
        exit,
        lanes: laneGuideOf(lanes),
      }))
      const paths = new Map(message.paths)
      const shifts = steadyShifts(new Map(message.shifts ?? []), paths)
      const signals = (message.signals ?? []).map(([node, x, z]): { node: number; at: Point } => ({
        node,
        at: [x, z],
      }))
      useLive.setState({ route: { ...route, paths, maneuvers, shifts, signals } })
      break
    }
    case 'routeNext':
      useLive.setState({ routeNext: message.next })
      break
    case 'weather':
      useLive.setState({ weather: message.weather })
      break
    case 'screen':
      // A layout this UI doesn't know yet (newer plugin) is treated like a screen without a profile.
      useLive.setState({ screenLayout: isScreenLayoutId(message.layout) ? message.layout : null })
      break
    case 'settings': {
      const cabin = useCabin.getState()
      cabin.setOemMode(message.truckStrip === 'off' ? 'off' : 'auto')
      if (message.wallpaper) useCabin.setState({ wallpaperId: message.wallpaper })
      // Chosen here before Cab Deck kept it with its settings: kept now.
      else if (cabin.wallpaperId !== DEFAULT_WALLPAPER_ID) postToHost({ type: 'wallpaper', id: cabin.wallpaperId })
      useCabin.setState({
        equalizer: toEqualizer(message.equalizer),
        equalizerCustom: message.equalizerCustom === true,
        mapBuildings: message.buildings !== false,
        mapRoads: message.roads !== false,
        mapColours: toMapColours(message.mapColours),
        mapLook: toDriveLook(message.mapLook),
      })
      useLive.setState({ chosenLanguage: typeof message.language === 'string' ? message.language : null })
      setIcons({
        iconSet: message.iconSet ?? null,
        iconStyle: isIconStyle(message.iconStyle) ? message.iconStyle : 'auto',
      })
      break
    }
    case 'spectrum':
      useLive.setState({ spectrum: message.bars })
      break
    case 'cursor':
      useLive.setState({ cursorByHost: message.host })
      break
    case 'noTransitions':
      stopTransitions()
      break
    case 'customize':
      useLooks.setState({ custom: { wallpapers: message.wallpapers, iconSets: message.iconSets } })
      break
    case 'cabdeck':
      useCabin.getState().setTruckScreen(!message.open)
      break
    case 'gameShown':
      useLive.setState({ gameShown: message.shown })
      break
    case 'menuGone':
      useLive.setState({ menuGone: message.gone })
      break
    case 'keybind':
      useLive.setState((live) => ({ keybind: { action: message.action, count: (live.keybind?.count ?? 0) + 1 } }))
      break
    case 'truckersmp':
      useLive.setState({
        truckersmp: message.on,
        truckersmpGame: message.game ?? null,
        ...(message.on ? {} : { nearby: null }),
      })
      break
    case 'nearby':
      useLive.setState({
        nearby:
          message.server === null || message.local === null
            ? null
            : { server: message.server, local: message.local, players: message.players, at: now() },
      })
      break
    case 'game':
      // The game closed: the screen goes off as with the truck's electrics (the kept apps go with it), and
      // the next game's first telemetry powers it on afresh.
      if (!message.running) {
        useLive.setState({ telemetry: null })
        useCabin.getState().powerEvent({ type: 'electrics', on: false, at: now() })
      }
      break
    case 'map':
      receiveMapFolder(message.folder, message.built)
      break
    default:
      return false
  }
  return true
}
