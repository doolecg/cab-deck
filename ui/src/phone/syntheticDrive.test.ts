import { describe, expect, it } from 'vitest'
import { seededRandom } from './jitter'
import { truckSmoother, type TruckState } from './smoothTruck'
import { syntheticRecording } from './syntheticDrive'
import { wobbleStats, type Frame } from './wobbleStats'

describe('the synthetic recording', () => {
  const recording = syntheticRecording({ seconds: 20 })

  it('has the connection messages, then telemetry in uneven reads of one to three samples', () => {
    expect(recording.batches[0].messages.some((m) => m.type === 'route')).toBe(true)
    const reads = recording.batches.slice(1)
    const counts = reads.map((b) => b.messages.filter((m) => m.type === 'telemetry').length)
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(1)
    expect(Math.max(...counts)).toBeLessThanOrEqual(3)
    expect(new Set(counts).size).toBeGreaterThan(1)
    const gaps = reads.slice(1).map((b, i) => b.t - reads[i].t)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(39)
    expect(Math.max(...gaps)).toBeLessThanOrEqual(160)
  })

  it('is the same each time for a seed', () => {
    expect(syntheticRecording({ seconds: 5 })).toEqual(syntheticRecording({ seconds: 5 }))
  })
})

describe('the smoother on a truck whose place and heading have noise', () => {
  const run = (noise: number, gain?: number) => {
    const random = seededRandom(3)
    const smoother = truckSmoother(gain === undefined ? {} : { positionGain: gain, headingGain: gain })
    const errors: number[] = []
    // A truck at 14 m/s round a 22 m circle, 20 samples a second, noise on each.
    const speed = 14
    const radius = 22
    const state = (ms: number, jitter: number): TruckState => {
      const angle = (speed * ms) / 1000 / radius
      const n = () => (random() - 0.5) * 2 * jitter
      return {
        x: radius * Math.sin(angle) + n(),
        y: 0,
        z: -radius * (1 - Math.cos(angle)) + n(),
        heading: 0.75 + angle / (2 * Math.PI),
        speed,
      }
    }
    for (let ms = 0; ms < 8000; ms += 50) {
      smoother.push(state(ms, noise), ms)
      const truck = smoother.at(ms)
      // How far off the circle the truck is drawn (along it, the timeline decides: not what is judged).
      if (truck && ms > 2000) errors.push(Math.abs(Math.hypot(truck.x, truck.z + radius) - radius))
    }
    return errors.reduce((a, b) => a + b, 0) / errors.length
  }

  it('takes out part of the noise and adds no lag round a turn', () => {
    const noisy = run(0.5, 1)
    const filtered = run(0.5)
    expect(filtered).toBeLessThan(noisy * 0.8)
    // Clean data: on the circle to within a third of a metre (the chords, the turn limit).
    expect(run(0)).toBeLessThan(0.3)
  })
})

describe('the wobble numbers', () => {
  const frame = (i: number, extra: Partial<Frame> = {}): Frame => ({
    t: i * 16.67,
    puck: [200, 400],
    canvas: [200, 400],
    world: [i * 0.3, 0],
    pixelsPerMetre: 4,
    arrow: 0,
    bearing: 90,
    ...extra,
  })

  it('counts nothing for a steady drive', () => {
    const stats = wobbleStats(Array.from({ length: 100 }, (_, i) => frame(i)))
    expect(stats.along.rms).toBeLessThan(1e-9)
    expect(stats.across.rms).toBeLessThan(1e-9)
    expect(stats.arrow.rms).toBeLessThan(1e-9)
    expect(stats.sync.max).toBe(0)
  })

  it('finds surges, an arrow shaking, and a puck out of step with the map', () => {
    const frames = Array.from({ length: 100 }, (_, i) =>
      frame(i, { world: [i * 0.3 + (i % 2) * 0.1, 0], arrow: (i % 2) * 2, canvas: [201, 400] }),
    )
    const stats = wobbleStats(frames)
    expect(stats.along.rms).toBeGreaterThan(0.2)
    expect(stats.arrow.rms).toBeGreaterThan(0.5)
    expect(stats.sync.rms).toBe(1)
  })
})
