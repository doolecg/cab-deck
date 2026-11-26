// First: the storage keys of Haulnav's days move to Cab Deck's names before any store reads them.
import '../shared/runStorageMigration'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// The window (slim/Shell.tsx): the live checklist, and the room (Companion.tsx) behind its Settings button. The
// old 11-step onboarding is never shown: the checklist installs.
import { Shell } from './slim/Shell'

// No right-click menu, as in an app (the browser's Back, Reload and Inspect have no place here); a text field
// keeps its own, for copy and paste.
document.addEventListener('contextmenu', (event) => {
  const target = event.target instanceof Element ? event.target : null
  if (!target?.closest('input, textarea, [contenteditable="true"]')) event.preventDefault()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Shell />
  </StrictMode>,
)
