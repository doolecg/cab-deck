import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-csp-worker.js?url'

/**
 * MapLibre, ready to make a map: the one place that imports it as a value. vite.config.ts points `maplibre-gl` at
 * its CSP build, whose main file has no copy of the worker (the ordinary build carries one, about 28 kB gzipped,
 * that never runs: see below), so the worker's address is set here. That is at this file's first import, so before
 * any `Map` is made, whichever page (the cabin's, the phone's, dev-map.html) draws one.
 *
 * The worker is its own file: the copy inlined in MapLibre's main bundle never starts once Vite has pre-bundled it.
 */
maplibregl.setWorkerUrl(workerUrl)

export default maplibregl
