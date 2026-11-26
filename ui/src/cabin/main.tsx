// First: the storage keys of Haulnav's days move to Cab Deck's names before any store reads them.
import '../shared/runStorageMigration'
import '@fontsource-variable/instrument-sans'
import '@fontsource-variable/inter'
// The YouTube app's type, as YouTube's own.
import '@fontsource-variable/roboto'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { CabinApp } from './CabinApp'
import { installDemo } from './demo'
import { Recovery } from './shell/Recovery'
import { useCabin, useLive } from './state/store'
import './shell/shell.css'
import './shell/liquidGlass.css'
import './shell/apple.css'

// Development builds expose the stores for console debugging and browser previews (`cabdeck.cabin`).
if (import.meta.env.DEV) {
  Object.assign(window, { cabdeck: { cabin: useCabin, live: useLive } })
}

installDemo()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Recovery>
      <CabinApp />
    </Recovery>
  </StrictMode>,
)
