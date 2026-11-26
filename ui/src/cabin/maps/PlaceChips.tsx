import { useText } from '../state/text'
import { FILTER_KINDS, toggleFilterKind, usePlaceFilter } from './placeFilter'
import type { DestinationKind } from './places'

/**
 * The overview's place filter (design 09 step 9): a row of chips, one a kind of place. With none pressed every place
 * shows; pressing some shows only those kinds. `className` lets the phone style the same row.
 */
export function PlaceChips({ className = 'place-filter' }: { className?: string }) {
  const text = useText()
  const kinds = usePlaceFilter((state) => state.kinds)
  return (
    <div className={className} role="group">
      {FILTER_KINDS.map((kind) => {
        const on = kinds?.includes(kind) ?? false
        return (
          <button
            key={kind}
            type="button"
            className={on ? 'place-chip on' : 'place-chip'}
            aria-pressed={on}
            onClick={() => toggleFilterKind(kind)}
          >
            {text.destinations.kinds[kind as DestinationKind]}
          </button>
        )
      })}
    </div>
  )
}
