import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { destinationView } from '../cabin/dashboard/destination'
import { placesAhead } from '../cabin/maps/alongRoute'
import { liveRouteProgress } from '../cabin/maps/liveMap'
import { useMapData, useMapScale } from '../cabin/maps/mapData'
import { PlaceBadge } from '../cabin/maps/PlaceBadge'
import { type Destination, distanceTo, nameOf, ownGarages, usePlaces } from '../cabin/maps/places'
import { useRecents } from '../cabin/maps/recents'
import { routeActions } from '../cabin/maps/routeAnswer'
import { useTruckAt } from '../cabin/maps/truckAt'
import { useCabin, useLive } from '../cabin/state/store'
import { type Strings, useText } from '../cabin/state/text'
import { formatTripDistance } from '../shared/format'
import { usePhone } from './connection'
import { closeSearch, homeKinds, kindResults, phoneResults, sayRoute, useSearchOpen } from './search'
import { MagnifierIcon } from './searchIcon'
import { doneText, outcomeText, type RouteChange, setGameRoute } from './setRoute'
import { phoneStrings } from './strings'

/**
 * The phone's place search and route setter (item 7): a full-screen panel over the drive screen, where a place found
 * (by name, by what it is, or from a stop chip) is sent to the game's GPS: Go, Add stop, or End route, the same the
 * cab's own Destinations card does, by `POST /route` (setRoute.ts). The game answers in up to 40 s, so the buttons are
 * off and say what's happening while it does. Nothing can be sent without the game running and the link up; the search
 * itself still works then.
 */

export function SearchSheet() {
  const text = useText()
  const phone = phoneStrings()
  const places = usePlaces()
  const scale = useMapScale()
  const from = useTruckAt()
  // The place a stop chip opened it on, if any: as it was when this opened.
  const [opened] = useState(() => useSearchOpen.getState().place)
  const remember = useRecents((state) => state.remember)
  const recents = useRecents((state) => state.places)
  const live = useLive(
    useShallow((state) => ({
      mph: state.mph,
      job: state.job !== null,
      route: state.route !== null,
      owned: state.ownedGarages,
      headquarters: state.headquarters,
      telemetry: state.telemetry !== null,
    })),
  )
  const link = usePhone((state) => state.link)
  const gameRunning = usePhone((state) => state.gameRunning)
  const demo = usePhone((state) => state.demo)
  const ready = !demo && link === 'live' && gameRunning !== false && live.telemetry
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<(typeof homeKinds)[number] | null>(null)
  const [chosen, setChosen] = useState<Destination | null>(opened)
  const [pending, setPending] = useState<RouteChange | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const mounted = useRef(true)

  // On a route, only the stops beside the rest of it, nearest along it first, as the cab's search.
  const ahead = useMemo(() => {
    const along = live.route && places ? liveRouteProgress() : null
    return along && places ? placesAhead(places, along.spans, along.progress) : null
    // `from` stands for the truck's place: worked out again as it moves (every 250 m).
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [live.route, places, from])
  const along = useMemo(() => (ahead ? new Map(ahead.map(({ place, along }) => [place, along])) : null), [ahead])

  // Opens with the keyboard up (a stop chip's card has none to type into), closes with Escape and the phone's back, and
  // gives the focus back to the button that opened it.
  useEffect(() => {
    mounted.current = true
    if (!opened) field.current?.focus()
    const opener = document.querySelector<HTMLElement>('.fab-search')
    history.pushState({ search: true }, '')
    const onPop = () => closeSearch()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeSearch()
    }
    window.addEventListener('popstate', onPop)
    window.addEventListener('keydown', onKey)
    return () => {
      mounted.current = false
      window.removeEventListener('popstate', onPop)
      window.removeEventListener('keydown', onKey)
      if ((history.state as { search?: boolean } | null)?.search) history.back()
      opener?.focus()
    }
  }, [opened])

  const run = async (action: RouteChange, place?: Destination) => {
    setPending(action)
    setProblem(null)
    const outcome = await setGameRoute(action, place)
    if (outcome.ok) {
      if (place) remember(place)
      sayRoute(doneText(action, outcome, text))
      if (mounted.current) closeSearch()
      return
    }
    const words = outcomeText(outcome, text, phone)
    if (mounted.current) {
      setPending(null)
      setProblem(words)
    } else {
      sayRoute(words)
    }
  }

  const distance = (place: Destination): string | null => {
    const metres = along?.get(place) ?? (from ? distanceTo(place, from) : null)
    return metres === null || !Number.isFinite(metres)
      ? null
      : formatTripDistance(metres * scale, text.decimal, live.mph)
  }

  let content: ReactNode
  if (chosen) {
    const kindName = text.destinations.kinds[chosen.kind]
    const name = nameOf(chosen, kindName)
    const there = distance(chosen)
    content = (
      <div className="search-card">
        <button type="button" className="search-back" onClick={() => setChosen(null)} disabled={pending !== null}>
          <BackIcon />
          {text.destinations.back}
        </button>
        <div className="search-card-head">
          <PlaceBadge kind={chosen.kind} />
          <div>
            <h2>{name}</h2>
            <p>
              {[kindName !== name ? kindName : null, chosen.city !== name ? chosen.city : null]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>
        {there && (
          <p className="search-away">
            {along?.has(chosen) ? text.destinations.alongTheRoute(there) : text.destinations.straightLine(there)}
          </p>
        )}
        <div className="search-actions">
          {routeActions(live.job, live.route).map((action, index) => (
            <button
              key={action}
              type="button"
              className={index === 0 ? 'search-action primary' : 'search-action'}
              disabled={!ready || pending !== null}
              onClick={() => run(action, chosen)}
            >
              {action === 'go' ? text.destinations.go : text.destinations.addStop}
            </button>
          ))}
        </div>
      </div>
    )
  } else if (places === undefined) {
    content = <p className="search-note">{text.destinations.loading}</p>
  } else if (places === null) {
    content = <p className="search-note">{text.destinations.noPlaces}</p>
  } else if (query.trim()) {
    const found = phoneResults(places, query, from, text.destinations.kinds, ahead)
    content =
      found.length === 0 ? (
        <p className="search-note">{text.destinations.noResults}</p>
      ) : (
        <ResultList places={found} distance={distance} onChoose={setChosen} text={text} />
      )
  } else if (kind) {
    content = (
      <>
        <button type="button" className="search-back" onClick={() => setKind(null)}>
          <BackIcon />
          {text.destinations.nearby[kind]}
        </button>
        <ResultList
          places={kindResults(places, kind, from, ahead)}
          distance={distance}
          onChoose={setChosen}
          text={text}
        />
      </>
    )
  } else {
    const garages = ownGarages(places, live.owned, live.headquarters)
    content = (
      <>
        {live.route && (
          // The trip on now, in one quiet card; ending a route the player set (not a job's) a small button in it.
          <RouteCard>
            {!live.job && (
              <button
                type="button"
                className="search-end"
                disabled={!ready || pending !== null}
                onClick={() => run('end')}
              >
                {text.destinations.endRoute}
              </button>
            )}
          </RouteCard>
        )}
        <section>
          <h3>{live.route ? text.destinations.alongRoute : text.destinations.findNearby}</h3>
          <div className="search-kinds">
            {homeKinds.map((each) => (
              <button key={each} type="button" onClick={() => setKind(each)}>
                <PlaceBadge kind={each} />
                <span>{text.destinations.nearby[each]}</span>
              </button>
            ))}
          </div>
        </section>
        {garages.length > 0 && (
          <section>
            <h3>{text.destinations.favourites}</h3>
            <ResultList places={garages} distance={distance} onChoose={setChosen} text={text} />
          </section>
        )}
        {recents.length > 0 && (
          <section>
            <h3>{text.destinations.recents}</h3>
            <ResultList places={recents} distance={distance} onChoose={setChosen} text={text} />
          </section>
        )}
      </>
    )
  }

  return (
    <div className="search" role="dialog" aria-modal="true" aria-label={phone.search}>
      <div className="search-bar">
        <label className="search-field">
          <MagnifierIcon />
          <input
            ref={field}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder={text.searchPlaces}
            aria-label={phone.search}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setChosen(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
          />
        </label>
        <button type="button" className="search-close" aria-label={phone.closeSearch} onClick={closeSearch}>
          <CloseIcon />
        </button>
      </div>
      <div className="search-body">
        {!ready && <p className="search-note">{phone.startGameToRoute}</p>}
        <div role="status" className="search-status">
          {pending ? (pending === 'go' ? text.destinations.finding : phone.settingRoute) : null}
        </div>
        {problem && (
          <p className="search-note error" role="alert">
            {problem}
          </p>
        )}
        {content}
      </div>
    </div>
  )
}

/** The route on now: where it goes (the job's place, or the town nearest its end) and when it gets there, with
 * `children` (the End route button) at its side; only that, without a route the cab can name. */
function RouteCard({ children }: { children: ReactNode }) {
  const text = useText()
  const data = useMapData()
  const hours24 = useCabin((state) => state.hours24)
  const live = useLive(
    useShallow((state) => ({
      job: state.job,
      route: state.route,
      telemetry: state.telemetry,
      clockShift: state.clockShift,
      mph: state.mph,
    })),
  )
  const end = live.route?.nodes.at(-1)?.position ?? null
  const view = destinationView(
    live.job,
    end,
    live.telemetry,
    data?.labels ?? [],
    text,
    live.clockShift,
    { hours24, period: text.timeOfDay },
    live.mph,
  )
  if (!view) return children
  return (
    <div className={view.late ? 'search-route late' : 'search-route'}>
      <span className="search-route-dot" aria-hidden />
      <span className="search-text">
        <span className="search-name">{view.subtitle ? `${view.title} · ${view.subtitle}` : view.title}</span>
        <span className="search-detail">{view.detail}</span>
      </span>
      {children}
    </div>
  )
}

function ResultList({
  places,
  distance,
  onChoose,
  text,
}: {
  places: readonly Destination[]
  distance: (place: Destination) => string | null
  onChoose(place: Destination): void
  text: Strings
}) {
  return (
    <div className="search-list">
      {places.map((place, index) => {
        const kindName = text.destinations.kinds[place.kind]
        const name = nameOf(place, kindName)
        const detail = [kindName !== name ? kindName : null, place.city !== name ? place.city : null].filter(Boolean)
        const away = distance(place)
        return (
          // Rows hold no state of their own: by position, whatever the places (two may share a node).
          <button key={index} type="button" className="search-row" onClick={() => onChoose(place)}>
            <PlaceBadge kind={place.kind} />
            <span className="search-text">
              <span className="search-name">{name}</span>
              {detail.length > 0 && <span className="search-detail">{detail.join(' · ')}</span>}
            </span>
            {away && <span className="search-distance">{away}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** A cross ("x"), Lucide's. */
function CloseIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  )
}

/** A back arrow ("chevron-left"), Lucide's. */
function BackIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="m15 18-6-6 6-6" />
    </svg>
  )
}
