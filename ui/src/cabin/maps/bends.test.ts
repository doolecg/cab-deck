import { describe, expect, it } from 'vitest'
import { BEND_MIN_LENGTH, bendStretches } from './bends'
import { offsetLine, type Point } from './route'

/** A straight line north from the origin, a point every `step` metres. */
const straight = (metres: number, step = 5): Point[] =>
  Array.from({ length: Math.round(metres / step) + 1 }, (_, i) => [0, -i * step])

/** An arc of `radius` m turning right through `degrees`, after `lead` m straight, a point every ~5 m. */
function curve(radius: number, degrees: number, lead = 100): Point[] {
  const points = straight(lead)
  const [cx, cz] = [radius, -lead]
  const steps = Math.max(2, Math.round((((degrees * Math.PI) / 180) * radius) / 5))
  for (let i = 1; i <= steps; i++) {
    const a = Math.PI - ((degrees * Math.PI) / 180) * (i / steps)
    points.push([cx + radius * Math.cos(a), cz - radius * Math.sin(a)])
  }
  return points
}

const length = (line: Point[]) =>
  line.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1])), 0)

describe('bendStretches', () => {
  it('finds nothing on a straight road or a wide motorway sweep', () => {
    expect(bendStretches(straight(400))).toEqual([])
    expect(bendStretches(curve(1000, 30))).toEqual([])
  })

  it('finds a tight bend, along it', () => {
    const bends = bendStretches(curve(50, 90))
    expect(bends).toHaveLength(1)
    expect(length(bends[0])).toBeGreaterThan(BEND_MIN_LENGTH)
    // It starts near where the curve does (100 m in), not at the start of the line.
    expect(bends[0][0][1]).toBeLessThan(-40)
  })

  it('leaves a lane change out', () => {
    const changed = offsetLine(straight(200), 0, 3.5)
    expect(bendStretches(changed)).toEqual([])
  })

  it('is empty for too few points', () => {
    expect(bendStretches([[0, 0]])).toEqual([])
  })
})
