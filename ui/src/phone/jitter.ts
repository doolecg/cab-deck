/**
 * Uneven Wi-Fi, for the demo (`phone.html?demo&jitter`) and the tests: samples made evenly are held back and let
 * go in bursts, as a phone on a busy home network gets them (several in one read, then nothing for a while).
 */

/** A small seeded random number generator (mulberry32): the same bursts each run. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** How long until the next burst is let go, ms: mostly soon, now and then a stall of a few hundred ms. */
export function nextBurstMs(random: () => number): number {
  const r = random()
  if (r < 0.65) return 15 + random() * 70
  if (r < 0.92) return 120 + random() * 180
  return 300 + random() * 300
}

/** When each of `made` (ms, in order) arrives, let go in bursts from `start`. */
export function burstyArrivals(made: readonly number[], random: () => number, start = 0): number[] {
  const arrivals: number[] = []
  let release = start + nextBurstMs(random)
  for (const time of made) {
    while (release < time) release += nextBurstMs(random)
    arrivals.push(release)
  }
  return arrivals
}
