import type { GuideLane, LaneArrow } from './laneGuide'

/**
 * The lanes before a turn as a row of arrows (the strip under the turn on the guidance card): each lane's
 * arrows, lit where the route can use the lane and dimmed where it can't. Drawn here, as strokes in the
 * card's text colour on a 24-unit square: a stem from the bottom up, then the way it goes with its head.
 * Hidden from assistive tech: the card's spoken text already says the turn.
 */

/** Each arrow's strokes, stem included, pointing up the square (the way the lane runs); lanes with
 * several arrows lay them over one stem. */
const ARROW_PATHS: Record<LaneArrow, string> = {
  straight: 'M12 22V4M6.5 9.5 12 4l5.5 5.5',
  left: 'M12 22V14a5 5 0 0 0-5-5H4M8 5 4 9l4 4',
  right: 'M12 22V14a5 5 0 0 1 5-5h3M16 5l4 4-4 4',
  'slight-left': 'M12 22V15L8 7M13.3 9.7 8 7l-1.1 5.9',
  'slight-right': 'M12 22V15L16 7M10.7 9.7 16 7l1.1 5.9',
  'u-turn': 'M16 22V10a4 4 0 0 0-8 0v6M5 13l3 4 3-4',
}

/** The strokes (an SVG path's `d`) that draw an arrow. */
export function laneArrowPath(arrow: LaneArrow): string {
  return ARROW_PATHS[arrow]
}

export function LaneStrip({ lanes, size = 26 }: { lanes: readonly GuideLane[]; size?: number }) {
  return (
    <div className="lane-strip" aria-hidden>
      {lanes.map((lane, index) => (
        <svg
          key={index}
          className={lane.lit ? 'lane lit' : 'lane'}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {lane.arrows.map((arrow) => (
            <path key={arrow} d={laneArrowPath(arrow)} />
          ))}
        </svg>
      ))}
    </div>
  )
}
