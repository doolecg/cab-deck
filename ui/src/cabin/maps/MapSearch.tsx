import { useEffect, useState } from 'react'
import { SearchGlyph } from '../keyboard/glyphs'
import { useKeyboard } from '../keyboard/store'
import { TextField } from '../keyboard/TextField'
import { useText } from '../state/text'
import { Destinations } from './Destinations'
import { clearPick, useMapPick } from './mapPick'
import type { Destination } from './places'
import { useSearchRequest } from './searchRequest'

/** How long the word that the game took a change stays over the map, ms. */
const CONFIRMATION_MS = 2500
/** Must match the panel's closing animation in maps.css: how long it takes to shrink back, ms. */
const CLOSING_MS = 280
const FIELD = 'map-search'

/**
 * Maps' search, always at hand: a button at the top of the map's column of buttons (a route can still take more
 * stops, the game's waypoints, put in order by the game), and the trip card's add stop and other routes open it too.
 * It opens Destinations (Destinations.tsx) under the search field: the panel grows out of the button, and shrinks back into it when it closes. The keyboard comes up when
 * the field is pressed, not with the panel (owner 2026-11-03).
 * A change the game takes closes it, with a word over the map.
 */
export function MapSearch() {
  const text = useText()
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed')
  const [query, setQuery] = useState('')
  const [initialPlace, setInitialPlace] = useState<Destination | null>(null)
  const picked = useMapPick((state) => state.place)
  const [confirmation, setConfirmation] = useState<{ text: string; id: number } | null>(null)
  const typing = useKeyboard((state) => state.field?.id === FIELD)
  // Asked to open from the trip card's buttons: not on mount (the count then is the one already made).
  const requested = useSearchRequest((state) => state.count)
  const [seen, setSeen] = useState(requested)
  if (requested !== seen) {
    setSeen(requested)
    if (phase === 'closed') setPhase('open')
  }

  // A place's pin tapped on the map (liveMap.ts): the panel opens on its card.
  useEffect(() => {
    if (!picked) return
    setInitialPlace(picked)
    setPhase('open')
    clearPick()
  }, [picked])

  useEffect(() => {
    if (!confirmation) return
    const timer = setTimeout(() => setConfirmation(null), CONFIRMATION_MS)
    return () => clearTimeout(timer)
  }, [confirmation])

  useEffect(() => {
    if (phase !== 'closing') return
    const timer = setTimeout(() => {
      setPhase('closed')
      setQuery('')
      setInitialPlace(null)
    }, CLOSING_MS)
    return () => clearTimeout(timer)
  }, [phase])

  const close = () => {
    useKeyboard.getState().detach(FIELD)
    setPhase('closing')
  }

  return (
    <>
      {phase !== 'closed' ? (
        <div className={`map-search glass${typing ? ' typing' : ''}${phase === 'closing' ? ' closing' : ''}`}>
          <div className="map-search-top">
            <TextField
              id={FIELD}
              value={query}
              onChange={setQuery}
              returnKind="search"
              hint={text.searchPlaces}
              label={text.search}
              icon={<SearchGlyph />}
            />
            <button type="button" data-back className="map-search-close" aria-label={text.close} onClick={close}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m7 7 10 10M17 7 7 17" />
              </svg>
            </button>
          </div>
          <div className="destinations">
            <Destinations
              key={initialPlace?.node ?? ''}
              query={query}
              field={FIELD}
              initialPlace={initialPlace}
              onDone={(message) => {
                close()
                setConfirmation({ text: message, id: Date.now() })
              }}
            />
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="map-search-button glass"
          aria-label={text.search}
          onClick={() => setPhase('open')}
        >
          <SearchGlyph />
        </button>
      )}
      {confirmation && (
        <div key={confirmation.id} className="map-confirmation glass" role="status">
          {/* In a part of its own: what's on a glass comes and goes with it (liquidGlass.css). */}
          <span>{confirmation.text}</span>
        </div>
      )}
    </>
  )
}
