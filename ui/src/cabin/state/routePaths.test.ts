import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function freshStore() {
  vi.stubGlobal('window', {})
  vi.stubGlobal('location', { search: '' })
  const { receiveHostMessage } = await import('./hostMessages')
  const { useLive } = await import('./store')
  return { receive: receiveHostMessage(() => 0), useLive }
}

describe('the route paths message', () => {
  it('keeps the lane guide of a turn and the route traffic lights, and drops a guide that is off', async () => {
    const { receive, useLive } = await freshStore()
    receive({ type: 'route', id: 5, nodes: [[0, 0, 0, -1, 100, 0]] })
    const guide = {
      arrows: [8, 40],
      at: [
        [10, -20],
        [14.5, -20],
      ],
      lit: [false, true],
      way: [0.6, -0.8],
    }
    receive({
      type: 'routePaths',
      id: 5,
      paths: [],
      maneuvers: [
        [4, 'right', 88, null, guide],
        [9, 'left', -90, null, { ...guide, arrows: [8, 0] }],
        [12, 'roundabout', -90, 3, null],
        [15, 'left', -90, null],
      ],
      shifts: [],
      signals: [[4, 10, -20.13]],
    })
    const route = useLive.getState().route
    expect(route?.maneuvers[0].lanes?.lanes.map((lane) => lane.lit)).toEqual([false, true])
    expect(route?.maneuvers.slice(1).map((maneuver) => maneuver.lanes)).toEqual([null, null, null])
    expect(route?.signals).toEqual([{ node: 4, at: [10, -20.13] }])
  })

  it('has no signals when an older host sends none', async () => {
    const { receive, useLive } = await freshStore()
    receive({ type: 'route', id: 6, nodes: [[0, 0, 0, -1, 100, 0]] })
    receive({ type: 'routePaths', id: 6, paths: [], maneuvers: [[4, 'right', 88, null]], shifts: [] })
    expect(useLive.getState().route?.signals).toEqual([])
  })
})
