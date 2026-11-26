/// <reference types="vitest/config" />
import { createReadStream, existsSync, readFileSync, readdirSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import react from '@vitejs/plugin-react'
import { type Plugin, defineConfig } from 'vite'
import { phoneBudget } from './phoneBudget.ts'

/**
 * Development-only folders (never shipped): Apple's/YouTube's own icons and wallpapers, and map data
 * exported from the developer's own game (players' maps come from their own games).
 */
const PLACEHOLDER_FOLDERS = [
  'public/placeholder-icons',
  'public/placeholder-icons-dark',
  'public/placeholder-wallpapers',
  'public/dev-map',
]

/**
 * Release builds (CABDECK_RELEASE=1, used by `tauri build`) must not contain the development placeholders
 * (see src/shared/icons.ts and src/shared/wallpapers.ts). Vite copies public/ into the build, so those
 * folders must be gone or empty before a release can be built.
 */
function noPlaceholders(): Plugin {
  return {
    name: 'cabdeck-no-placeholders',
    apply: 'build',
    buildStart() {
      if (process.env.CABDECK_RELEASE !== '1') return
      for (const relative of PLACEHOLDER_FOLDERS) {
        const folder = resolve(import.meta.dirname, relative)
        if (existsSync(folder) && readdirSync(folder).length > 0) {
          this.error(
            `Release build blocked: ${relative} still contains placeholders. Replace them with Cab Deck's own assets first.`,
          )
        }
      }
    },
  }
}

/**
 * The development map (public/dev-map, see src/cabin/maps/mapData.ts), served straight from disk: Vite
 * doesn't watch it (see `server.watch`), so it wouldn't know of an export made after it started. A tile
 * the export left out holds nothing (open sea, drawn as the map's ground), so it's answered empty rather
 * than with the page Vite gives unknown addresses.
 */
function devMap(): Plugin {
  const ROOT = resolve(import.meta.dirname, 'public/dev-map')
  const TILE = /\/tiles(?:-\d+)?\/\d+\/\d+\/\d+\.pbf$/
  const TYPES: Record<string, string> = {
    '.pbf': 'application/x-protobuf',
    '.json': 'application/json',
    '.png': 'image/png',
  }
  return {
    name: 'cabdeck-dev-map',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = decodeURIComponent(request.url?.split('?')[0] ?? '')
        if (!path.startsWith('/dev-map/')) return next()
        const file = resolve(ROOT, `.${path.slice('/dev-map'.length)}`)
        const type = TYPES[extname(file)]
        if (!file.startsWith(ROOT + sep) || !type) return next()
        if (!existsSync(file)) {
          response.statusCode = TILE.test(path) ? 204 : 404
          response.end()
          return
        }
        response.setHeader('Content-Type', type)
        // A new export is a new folder, but the manifest naming it is rewritten in place.
        response.setHeader('Cache-Control', 'no-cache')
        createReadStream(file).pipe(response)
      })
    },
  }
}

// Three pages: the companion window (index.html, shown by Tauri), the in-cabin screen (cabin.html, rendered
// offscreen by the Cab Deck host and streamed onto the truck's GPS screen) and the phone GPS (phone.html, served to
// a phone's browser on the home Wi-Fi by the host's phone server, crates/host phone.rs).
/** Cab Deck's version: the workspace's (Cargo.toml), for the page outside the app (the preview). */
const VERSION = /^version = "([^"]+)"/m.exec(readFileSync(resolve(import.meta.dirname, '../Cargo.toml'), 'utf8'))?.[1]

/**
 * The phone page in development (`npm run dev`, then /phone.html) talks to a real Cab Deck's phone server through
 * this proxy: the server sends no CORS headers, so the page asks Vite's own origin and Vite passes the requests on.
 * `CABDECK_PHONE_SERVER=http://192.168.1.20:8765` points it at another PC (the server answers only the home
 * network's addresses).
 */
const PHONE_SERVER = process.env.CABDECK_PHONE_SERVER ?? 'http://127.0.0.1:8765'
const PHONE_PROXY = Object.fromEntries(['/pair', '/events', '/maps/'].map((path) => [path, { target: PHONE_SERVER }]))

export default defineConfig({
  define: { __CABDECK_VERSION__: JSON.stringify(VERSION ?? '') },
  // MapLibre's CSP build: the ordinary one carries a copy of its worker inside (~28 kB gzipped) that never runs, as
  // the worker is its own file (src/cabin/maps/maplibre.ts, which sets its address before any map is made).
  resolve: { alias: [{ find: /^maplibre-gl$/, replacement: 'maplibre-gl/dist/maplibre-gl-csp.js' }] },
  plugins: [react(), noPlaceholders(), devMap(), phoneBudget()],
  clearScreen: false,
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Node 25 and later have a built-in `localStorage`, empty without a file: zustand's stores then save into
    // nothing and throw, where an older Node had none and the stores went unsaved. Off, as the tests expect.
    execArgv: ['--no-experimental-webstorage'],
  },
  server: {
    port: 5173,
    strictPort: true,
    // The development map's tiles are tens of thousands of files (and more with each export kept): watching
    // them only slows the server's start. They're served from disk all the same.
    watch: { ignored: ['**/public/dev-map/**'] },
    proxy: PHONE_PROXY,
  },
  build: {
    target: 'es2023',
    rollupOptions: {
      input: {
        companion: resolve(import.meta.dirname, 'index.html'),
        cabin: resolve(import.meta.dirname, 'cabin.html'),
        phone: resolve(import.meta.dirname, 'phone.html'),
        // The phone's service worker, served at /sw.js (its own file at the root, so its scope is the whole page).
        sw: resolve(import.meta.dirname, 'src/phone/sw.ts'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
})
