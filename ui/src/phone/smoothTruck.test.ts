import { describe, expect, it } from 'vitest'
import { FOLLOW_DELAY_MS, type TruckSample, truckAt } from '../cabin/maps/camera'
import { burstyArrivals, seededRandom } from './jitter'
import { headingDelta, truckSmoother, type TruckState } from './smoothTruck'

const FRAME = 1000 / 60

/** A truck heading north (-z) at `speed`, at `time` ms. */
const north = (time: number, speed = 20): TruckState => ({ x: 0, y: 0, z: (-speed * time) / 1000, heading: 0, speed })

/** Samples made every 50 ms for `ms`, as the host makes them. */
const madeTimes = (ms: number, every = 50) => Array.from({ length: Math.floor(ms / every) }, (_, i) => i * every)

/** How far the truck moves from one frame to the next, frames `from` to `to` ms, the truck read by `read`. */
function frameSteps(read: (now: number) => { x: number; z: number } | null, from: number, to: number): number[] {
  const steps: number[] = []
  let previous: { x: number; z: number } | null = null
  for (let now = from; now < to; now += FRAME) {
    const truck = read(now)
    if (truck && previous) steps.push(Math.hypot(truck.x - previous.x, truck.z - previous.z))
    previous = truck
  }
  return steps
}

/** The spread of the steps against their mean (0: perfectly even). */
function unevenness(steps: number[]): number {
  const mean = steps.reduce((a, b) => a + b, 0) / steps.length
  const variance = steps.reduce((a, b) => a + (b - mean) ** 2, 0) / steps.length
  return Math.sqrt(variance) / mean
}

/** Feeds a smoother the samples arrived by `now`, then reads it, as the page's frames do. */
function player(made: number[], arrivals: number[], state: (time: number) => TruckState) {
  const smoother = truckSmoother()
  let next = 0
  return (now: number) => {
    while (next < made.length && arrivals[next] <= now) {
      smoother.push(state(made[next]), arrivals[next])
      next++
    }
    return smoother.at(now)
  }
}

describe('the phone truck smoother', () => {
  const made = madeTimes(12_000)
  const bursty = burstyArrivals(made, seededRandom(7), 40)

  it('moves the truck evenly from frame to frame when samples arrive in bursts', () => {
    const smooth = unevenness(frameSteps(player(made, bursty, north), 1000, 11_000))
    // The cab's own way (timed by arrival, 70 ms behind), for comparison: it leaps and stops.
    const samples: TruckSample[] = []
    let next = 0
    const cab = (now: number) => {
      while (next < made.length && bursty[next] <= now) samples.push({ time: bursty[next], ...north(made[next++]) })
      return truckAt(samples, now - FOLLOW_DELAY_MS)
    }
    const raw = unevenness(frameSteps(cab, 1000, 11_000))
    expect(raw).toBeGreaterThan(0.8)
    expect(smooth).toBeLessThan(0.1)
  })

  it('keeps the truck at its real speed, a little behind the newest sample', () => {
    const read = player(made, bursty, north)
    let truck = null
    for (let now = 0; now <= 8000; now += FRAME) truck = read(now)
    // 20 m/s: about 8000 ms less the delay and the network's lag, never ahead of the newest made.
    expect(-truck!.z).toBeGreaterThan((8000 - 120 - 600) * 0.02)
    expect(-truck!.z).toBeLessThan(8000 * 0.02)
    const steps = frameSteps(read, 8000, 10_000)
    const mean = steps.reduce((a, b) => a + b, 0) / steps.length
    expect(mean).toBeCloseTo((20 * FRAME) / 1000, 1)
  })

  it('times a step by distance over speed: a sample the server skipped is a longer step, not a leap', () => {
    const smoother = truckSmoother({ delayMs: 0 })
    smoother.push(north(0), 0)
    smoother.at(0)
    // 50 ms, then 150 ms of driving (two skipped) arriving together.
    smoother.push(north(50), 60)
    smoother.push(north(200), 61)
    const at = (now: number) => -smoother.at(now)!.z
    expect(at(61)).toBeLessThan(2.5)
    expect(at(161)).toBeCloseTo(3.2, 0)
  })

  it('goes on along the heading when the samples run dry, for a moment only', () => {
    const smoother = truckSmoother({ delayMs: 100, maxExtrapolateMs: 300 })
    for (let t = 0; t <= 1000; t += 50) smoother.push(north(t), t)
    smoother.at(900)
    for (let now = 900; now <= 1000; now += FRAME) smoother.at(now)
    // The newest is 20 m in; 200 ms on it's further (dead reckoning), and never past 300 ms' worth.
    expect(-smoother.at(1200)!.z).toBeGreaterThan(20.5)
    for (let now = 1200; now <= 3000; now += FRAME) smoother.at(now)
    expect(-smoother.at(3000)!.z).toBeLessThanOrEqual(20 + 0.3 * 20 + 1e-6)
    expect(-smoother.at(3000)!.z).toBeGreaterThan(25)
  })

  it('turns the short way across north (headings 0.98 to 0.02)', () => {
    expect(headingDelta(0.98, 0.02)).toBeCloseTo(0.04, 10)
    expect(headingDelta(0.02, 0.98)).toBeCloseTo(-0.04, 10)
    const smoother = truckSmoother({ delayMs: 0 })
    smoother.push({ ...north(0), heading: 0.98 }, 0)
    smoother.at(0)
    smoother.push({ ...north(50), heading: 0.02 }, 50)
    for (let now = 0; now <= 50; now += 5) {
      const heading = smoother.at(now)!.heading
      expect(heading > 0.97 || heading < 0.03).toBe(true)
    }
  })

  it('holds a parked truck still: its heading noise and bursty arrivals move nothing', () => {
    const smoother = truckSmoother()
    const random = seededRandom(3)
    const parked = (noise: number): TruckState => ({ x: 5, y: 1, z: 5, heading: 0.25 + noise, speed: 0 })
    smoother.push(parked(0), 0)
    let first = null
    for (let now = 0; now < 5000; now += FRAME) {
      if (random() < 0.3) smoother.push(parked((random() - 0.5) * 0.004), now)
      const truck = smoother.at(now)!
      first ??= truck
      expect(truck.x).toBe(5)
      expect(truck.z).toBe(5)
      // ±0.7° of noise: the heading drawn barely moves (at most a creep's turn).
      expect(Math.abs(headingDelta(first.heading, truck.heading))).toBeLessThan(0.002)
    }
  })

  it('starts off again smoothly after a stop', () => {
    const smoother = truckSmoother()
    const state = (time: number): TruckState => {
      // Parked for 2 s, then 2 m/s² for 4 s.
      const t = Math.max(0, time - 2000) / 1000
      return { x: 0, y: 0, z: -t * t, heading: 0, speed: 2 * t }
    }
    const times = madeTimes(6000)
    const arrivals = burstyArrivals(times, seededRandom(11))
    let next = 0
    let previous = 0
    for (let now = 0; now < 6500; now += FRAME) {
      while (next < times.length && arrivals[next] <= now) smoother.push(state(times[next]), arrivals[next++])
      const truck = smoother.at(now)
      if (!truck) continue
      // Never backwards, never a leap (8 m/s at most here: 0.14 m a frame).
      expect(-truck.z).toBeGreaterThanOrEqual(previous - 1e-9)
      expect(-truck.z - previous).toBeLessThan(0.4)
      previous = -truck.z
    }
    expect(previous).toBeGreaterThan(10)
  })

  it('snaps to a teleport (a ferry, a new game) rather than gliding across', () => {
    const smoother = truckSmoother()
    for (let t = 0; t <= 1000; t += 50) smoother.push(north(t), t)
    for (let now = 0; now <= 1000; now += FRAME) smoother.at(now)
    smoother.push({ x: 50_000, y: 0, z: 9000, heading: 0.5, speed: 0 }, 1010)
    const truck = smoother.at(1020)!
    expect(truck.x).toBe(50_000)
    expect(truck.z).toBe(9000)
    expect(truck.heading).toBe(0.5)
  })

  it('answers the same for the same frame time', () => {
    const smoother = truckSmoother()
    expect(smoother.at(0)).toBeNull()
    smoother.push(north(0), 0)
    smoother.push(north(50), 50)
    const a = smoother.at(100)
    expect(smoother.at(100)).toBe(a)
    smoother.reset()
    expect(smoother.at(200)).toBeNull()
  })
})
