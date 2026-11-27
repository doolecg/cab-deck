import { describe, expect, it } from 'vitest'
import {
  bearingDelta,
  bearingOf,
  blendPose,
  type CameraPose,
  CITY_LOOK,
  cityLook,
  clampZoomOffset,
  inCity,
  OPEN_LOOK,
  townLookFor,
  leftCover,
  TRUCK_TOWN,
  zoomOffsetFor,
  damp,
  dampBearing,
  easeInOut,
  samePose,
  type TruckSample,
  truckAt,
  zoomForSpeed,
  FAST_EXTRA,
  BEARING_LEAD_MAX,
  leadBearing,
  turnRate,
} from './camera'
import { labelRange, metresBetween, pixelsPerMetre, toLngLat } from './projection'

const sample = (time: number, x: number, heading: number): TruckSample => ({ time, x, y: 0, z: 0, heading, speed: 10 })

describe('bearingOf', () => {
  it("turns the game's counter-clockwise turns into compass degrees", () => {
    expect(bearingOf(0)).toBe(0)
    expect(bearingOf(0.25)).toBe(270) // facing west
    expect(bearingOf(0.75)).toBe(90) // facing east
  })
})

describe('bearingDelta', () => {
  it('takes the short way round', () => {
    expect(bearingDelta(350, 10)).toBe(20)
    expect(bearingDelta(10, 350)).toBe(-20)
  })
})

describe('truckAt', () => {
  const samples = [sample(0, 0, 0.95), sample(50, 10, 0.05)]

  it('moves between samples, turning the short way', () => {
    const middle = truckAt(samples, 25)!
    expect(middle.x).toBe(5)
    expect(middle.heading).toBeCloseTo(0)
  })

  it('holds the last sample when time runs past it, and copes with none', () => {
    expect(truckAt(samples, 80)!.x).toBe(10)
    expect(truckAt([], 0)).toBeNull()
  })
})

describe('zoomForSpeed', () => {
  it('pulls out as speed rises, within bounds', () => {
    expect(zoomForSpeed(0)).toBe(17.2)
    expect(zoomForSpeed(25)).toBeCloseTo(15.9 - 1.12, 1)
    // Town speeds are as before; the open road at motorway speed goes 1.4 levels wider still.
    expect(zoomForSpeed(65 / 3.6)).toBeCloseTo(17.2 - 1.3 * (0.6429 ** 2 * (3 - 2 * 0.6429)))
    expect(zoomForSpeed(100 / 3.6)).toBeCloseTo(17.2 - 1.3 - FAST_EXTRA)
    expect(zoomForSpeed(130 / 3.6)).toBeCloseTo(zoomForSpeed(100 / 3.6))
    expect(zoomForSpeed(90 / 3.6)).toBeLessThan(15.9 - 1)
    expect(zoomForSpeed(-5)).toBe(17.2)
    expect(zoomForSpeed(10)).toBeLessThan(zoomForSpeed(5))
  })
})

describe('bearing lead', () => {
  it('estimates the turn rate, the short way round, and settles on it', () => {
    let rate = 0
    for (let i = 0; i < 100; i++) rate = turnRate(rate, 359, 1, 50)
    expect(rate).toBeCloseTo(40, 0)
    expect(turnRate(5, 10, 20, 0)).toBe(5)
  })
  it('leans into a turn, a little, and never past its limit', () => {
    expect(leadBearing(90, 0)).toBe(90)
    // Past the dead band: 0.3 s of the rate beyond it.
    expect(leadBearing(90, 14)).toBeCloseTo(93)
    expect(leadBearing(90, -14)).toBeCloseTo(87)
    expect(leadBearing(90, 500)).toBeCloseTo(90 + BEARING_LEAD_MAX)
    expect(leadBearing(359, 24)).toBeCloseTo(5)
  })
  it('follows the heading with a damped step: small steering moves the view gently', () => {
    let view = 0
    for (let i = 0; i < 6; i++) view = dampBearing(view, leadBearing(3, 0), 16, 450)
    expect(view).toBeGreaterThan(0)
    expect(view).toBeLessThan(1)
  })
})

describe('damping', () => {
  it('approaches the target without overshooting, the short way for bearings', () => {
    const next = damp(0, 100, 16, 100)
    expect(next).toBeGreaterThan(0)
    expect(next).toBeLessThan(100)
    const bearing = dampBearing(355, 5, 1e6, 100)
    expect(bearing).toBeCloseTo(5)
  })
})

describe('projection', () => {
  it('maps metres to degrees on the equator, z south', () => {
    const [lng, lat] = toLngLat(111_319.490_793_273_57, 111_319.490_793_273_57)
    expect(lng).toBeCloseTo(1)
    expect(lat).toBeCloseTo(-1)
    // 2^zoom * 512 pixels around the world.
    expect(pixelsPerMetre(0) * 40_075_016.686).toBeCloseTo(512, 1)
  })
})

describe('labels', () => {
  it('show within a range that shrinks as the map zooms in', () => {
    expect(metresBetween(toLngLat(0, 0), toLngLat(300, 400))).toBeCloseTo(500)
    expect(labelRange(16, 1000)).toBeCloseTo(2 * labelRange(17, 1000))
    // The driving view (zoom ~16, ~1000 px): a couple of kilometres, not the next city 12 km away.
    expect(labelRange(16, 1000)).toBeGreaterThan(1500)
    expect(labelRange(16, 1000)).toBeLessThan(3000)
  })
})

describe('recentring', () => {
  const from: CameraPose = { center: [0, 0], zoom: 13, bearing: 350, pitch: 52 }
  const to: CameraPose = { center: [2, 4], zoom: 17, bearing: 10, pitch: 52 }

  it('glides between poses, turning the short way', () => {
    expect(blendPose(from, to, 0)).toEqual(from)
    expect(blendPose(from, to, 1)).toEqual(to)
    const middle = blendPose(from, to, 0.5)
    expect(middle.center).toEqual([1, 2])
    expect(middle.zoom).toBe(15)
    expect(middle.bearing).toBeCloseTo(0)
  })

  it('eases in and out, and stays within its ends', () => {
    expect(easeInOut(0)).toBe(0)
    expect(easeInOut(1)).toBe(1)
    expect(easeInOut(0.5)).toBe(0.5)
    expect(easeInOut(0.1)).toBeLessThan(0.1)
    expect(easeInOut(-1)).toBe(0)
    expect(easeInOut(2)).toBe(1)
  })

  it('keeps the following zoom within reach of its speed zoom', () => {
    expect(clampZoomOffset(1)).toBe(1)
    expect(clampZoomOffset(9)).toBe(2)
    expect(clampZoomOffset(-9)).toBe(-4)
  })
})

describe('samePose', () => {
  const pose: CameraPose = { center: [0.2, -0.5], zoom: 15, bearing: 359.9995, pitch: 60 }

  it('ignores differences too small to see, the bearing across north included', () => {
    expect(samePose(pose, { ...pose, center: [0.2 + 5e-8, -0.5], bearing: 0.0002 })).toBe(true)
  })

  it('notices any that show', () => {
    expect(samePose(pose, { ...pose, center: [0.2 + 1e-6, -0.5] })).toBe(false)
    expect(samePose(pose, { ...pose, zoom: 15.001 })).toBe(false)
    expect(samePose(pose, { ...pose, bearing: 0.1 })).toBe(false)
  })
})

describe('zoomOffsetFor', () => {
  it('keeps a zoom chosen while browsing, as an offset from the speed zoom', () => {
    // Parked (speed zoom 17.2), zoomed in to 18.7: 1.5 closer, which stays 1.5 closer at any speed.
    expect(zoomOffsetFor(18.7, 0)).toBeCloseTo(1.5)
    expect(zoomForSpeed(25) + zoomOffsetFor(18.7, 0)).toBeCloseTo(zoomForSpeed(25) + 1.5)
    // No further than the camera may be pulled in or out.
    expect(zoomOffsetFor(30, 0)).toBe(2)
    expect(zoomOffsetFor(5, 0)).toBe(-4)
  })
})

describe('town driving camera', () => {
  it('is town in a low local scale at town speed, with hysteresis at its edge', () => {
    expect(inCity(false, 3, 10)).toBe(true)
    expect(inCity(false, 19, 10)).toBe(false)
    expect(inCity(false, 10, 10)).toBe(false) // between: not yet in
    expect(inCity(true, 10, 10)).toBe(true) // between: not yet out
    expect(inCity(true, 14, 10)).toBe(false)
  })
  it('is never town fast, or with no scale', () => {
    expect(inCity(true, 3, 25)).toBe(false)
    expect(inCity(false, 0, 5)).toBe(false)
    expect(inCity(false, Number.NaN, 5)).toBe(false)
  })
  it('eases from the open look to the town look without leaving the range', () => {
    expect(cityLook(0)).toEqual(OPEN_LOOK)
    expect(cityLook(1)).toEqual(CITY_LOOK)
    let last = cityLook(0).pitch
    for (let i = 1; i <= 20; i++) {
      const { pitch } = cityLook(i / 20)
      expect(pitch).toBeGreaterThanOrEqual(last)
      expect(pitch - last).toBeLessThan(5)
      last = pitch
    }
    expect(cityLook(-1)).toEqual(OPEN_LOOK)
    expect(cityLook(2)).toEqual(CITY_LOOK)
  })
  it('keeps the town pitch within the map’s limit and the truck on the screen', () => {
    expect(CITY_LOOK.pitch).toBeLessThanOrEqual(80)
    expect(CITY_LOOK.puckFromTop).toBeLessThan(0.9)
  })
  it('is a tilted look-ahead view on the open road and a closer, steeper one in town', () => {
    expect(OPEN_LOOK.pitch).toBeGreaterThanOrEqual(45)
    expect(OPEN_LOOK.pitch).toBeLessThan(TRUCK_TOWN.pitch)
    expect(CITY_LOOK.pitch).toBe(72)
    expect(CITY_LOOK.zoomBoost - OPEN_LOOK.zoomBoost).toBeGreaterThanOrEqual(2)
  })
  it('only goes back into town below the re-entry speed, so the town edge at the limit does not flip it', () => {
    expect(inCity(true, 3, 65 / 3.6)).toBe(true)
    expect(inCity(false, 3, 65 / 3.6)).toBe(false)
    expect(inCity(false, 3, 50 / 3.6)).toBe(true)
  })
  it('leans nothing into a straight road wobble, and a little into a real turn', () => {
    expect(leadBearing(90, 3)).toBe(90)
    expect(leadBearing(90, -3)).toBe(90)
    expect(leadBearing(90, 20)).toBeGreaterThan(90)
    expect(leadBearing(90, 200)).toBe(90 + BEARING_LEAD_MAX)
  })
  it('puts town driving at zoom 18.5 to 19.5 at town speeds, and takes less on a small screen', () => {
    for (const kmh of [0, 20, 40]) {
      const zoom = zoomForSpeed(kmh / 3.6) + townLookFor(1600, 900).zoomBoost
      expect(zoom).toBeGreaterThanOrEqual(18.5)
      expect(zoom).toBeLessThanOrEqual(19.5)
    }
    expect(townLookFor(800, 400).zoomBoost).toBeLessThan(townLookFor(1600, 900).zoomBoost)
    expect(cityLook(1, townLookFor(800, 400)).zoomBoost).toBe(townLookFor(800, 400).zoomBoost)
  })
  it('gives a portrait phone less tilt and zoom than the wide screen', () => {
    const phone = townLookFor(400, 850)
    expect(phone.pitch).toBeLessThan(townLookFor(1600, 900).pitch)
    expect(phone.zoomBoost).toBeLessThan(townLookFor(1600, 900).zoomBoost)
    expect(cityLook(1, phone).pitch).toBe(phone.pitch)
  })
  it('tilts the truck screen to about 64 degrees, up enough to see far down the road', () => {
    for (const [width, height] of [
      [1093, 688],
      [1280, 720],
      [1100, 560],
    ]) {
      expect(townLookFor(width, height)).toBe(TRUCK_TOWN)
    }
    expect(TRUCK_TOWN.pitch).toBeGreaterThanOrEqual(60)
    expect(TRUCK_TOWN.pitch).toBeLessThanOrEqual(66)
    expect(townLookFor(1600, 900).pitch).toBeGreaterThan(TRUCK_TOWN.pitch)
  })
  it('leaves the truck screen left column out of the truck place, and nothing elsewhere', () => {
    expect(leftCover(1093, 688)).toBeGreaterThan(250)
    expect(leftCover(1093, 688)).toBeLessThan(400)
    expect(leftCover(400, 850)).toBe(0)
    expect(leftCover(800, 400)).toBe(0)
    expect(leftCover(1600, 900)).toBe(0)
  })
})
