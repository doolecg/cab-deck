import { gzipSync } from 'node:zlib'
import type { Plugin } from 'vite'

/** What the phone's first load may weigh on the wire, kB gzipped: its code, the code it imports at once, its styles. */
export const PHONE_BUDGET_KB = 440

interface Piece {
  fileName: string
  code?: string
  source?: string | Uint8Array
  imports?: string[]
  dynamicImports?: string[]
  viteMetadata?: { importedCss: Set<string> }
}

/**
 * The phone's size budget (see docs/design/02-08-weight-https-app.md): the phone page is loaded over the home Wi-Fi by a
 * phone, so what it fetches at once is kept small. Adds up, gzipped (as phone_compress.rs sends them), the `phone`
 * chunk, every chunk it imports statically and their styles; the lazily loaded ones (a language, the map's worker) are
 * not on the way in. Over the budget is a warning, and an error in a release build (CABDECK_RELEASE=1).
 *
 * Also the service worker (`sw`, src/phone/sw.ts): it is its own entry, served at `/sw.js`, and imports nothing, so a
 * shared chunk's hashed name can never be missing from what the worker was installed from.
 */
export function phoneBudget(): Plugin {
  return {
    name: 'cabdeck-phone-budget',
    apply: 'build',
    generateBundle(_options, bundle) {
      const pieces = bundle as unknown as Record<string, Piece>
      const entry = Object.values(pieces).find((piece) => piece.fileName.startsWith('assets/phone-') && piece.code)
      if (!entry) return
      const seen = new Set<string>()
      const styles = new Set<string>()
      let bytes = 0
      const add = (piece: Piece): void => {
        if (seen.has(piece.fileName)) return
        seen.add(piece.fileName)
        bytes += gzipSync(piece.code ?? '').length
        for (const css of piece.viteMetadata?.importedCss ?? []) styles.add(css)
        for (const name of piece.imports ?? []) if (pieces[name]) add(pieces[name])
      }
      add(entry)
      for (const css of styles) {
        const style = pieces[css]
        if (style?.source !== undefined) bytes += gzipSync(style.source).length
      }
      const kilobytes = bytes / 1000
      this.info(`phone page ${kilobytes.toFixed(1)} kB gz (budget ${PHONE_BUDGET_KB})`)
      if (kilobytes > PHONE_BUDGET_KB) {
        const message = `The phone page is ${kilobytes.toFixed(1)} kB gzipped, over its budget of ${PHONE_BUDGET_KB}.`
        if (process.env.CABDECK_RELEASE === '1') this.error(message)
        this.warn(message)
      }

      const worker = Object.values(pieces).find((piece) => piece.fileName === 'sw.js')
      if (worker && ((worker.imports?.length ?? 0) > 0 || (worker.dynamicImports?.length ?? 0) > 0)) {
        this.error(
          'sw.js imports other chunks: the service worker must be one file (src/phone/sw.ts imports only swPolicy).',
        )
      }
    },
  }
}
