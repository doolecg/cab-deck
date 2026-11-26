import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { buildingMeshes } from './buildingMeshes'
import { loadMapData } from './mapData'
import { NO_ENTRY_ICON, drawNoEntry } from './placeIcons'
import { METRES_PER_DEGREE } from './projection'
import { raisedRoads } from './raisedRoads'
import type { MapPaint } from './palettes'
import { mapStyle } from './style'
import { addSeaProtocol } from './seaTiles'

/** The development map alone (dev-map.html), to look at a place: `?at=<x>,<z>&zoom=17&look=dark&colours=road&pitch=0&bearing=0`,
 * x and z in game metres. The map's `window.haulnavMap` for looking into it. */
const query = new URLSearchParams(location.search)
const [x, z] = (query.get('at') ?? '0,0').split(',').map(Number)

const paint: MapPaint = {
  appearance: query.get('look') === 'light' ? 'light' : 'dark',
  colours: query.get('colours') === 'classic' ? 'classic' : 'road',
  quiet: query.has('quiet'),
}

void loadMapData().then((data) => {
  if (!data) return
  addSeaProtocol(maplibregl)
  const map = new maplibregl.Map({
    container: 'map',
    style: mapStyle(paint, data),
    center: [x / METRES_PER_DEGREE, -z / METRES_PER_DEGREE],
    zoom: Number(query.get('zoom') ?? 17),
    pitch: Number(query.get('pitch') ?? 0),
    bearing: Number(query.get('bearing') ?? 0),
    maxZoom: 21,
    attributionControl: false,
    fadeDuration: 0,
    canvasContextAttributes: { antialias: true, preserveDrawingBuffer: true },
  })
  if (data.raised) {
    const raised = raisedRoads(map, data.raised, () => paint)
    map.on('render', () => raised.update(performance.now()))
    Object.assign(window, { haulnavRaised: raised })
  }
  if (data.meshes) {
    const meshes = buildingMeshes(map, data.meshes, () => paint)
    map.on('render', () => meshes.update(performance.now()))
    Object.assign(window, { haulnavMeshes: meshes })
  }
  map.on('styleimagemissing', ({ id }: { id: string }) => {
    if (id === NO_ENTRY_ICON && !map.hasImage(id)) {
      map.addImage(id, drawNoEntry(window.devicePixelRatio || 1), { pixelRatio: window.devicePixelRatio || 1 })
    }
  })
  // A page in a hidden pane gets no animation frames: going to a place draws it by hand until its tiles are in.
  const go = async (gameX: number, gameZ: number, zoom: number) => {
    map.jumpTo({ center: [gameX / METRES_PER_DEGREE, -gameZ / METRES_PER_DEGREE], zoom })
    for (let round = 0; round < 10; round++) {
      map.redraw()
      await new Promise((done) => setTimeout(done, 200))
    }
    map.redraw()
  }
  Object.assign(window, { haulnavMap: map, haulnavGo: go })
})
