import { describe, expect, it } from 'vitest'
import { nowPlayingReport } from './nowPlayingReport'

describe('nowPlayingReport', () => {
  it('says the player, the song and whether it plays', () => {
    expect(nowPlayingReport('spotify', { title: 'T', by: 'A', playing: true })).toEqual({
      type: 'nowPlaying',
      source: 'spotify',
      title: 'T',
      artist: 'A',
      playing: true,
    })
  })

  it('says nothing is playing with no player or no song', () => {
    const none = { type: 'nowPlaying', source: null, title: '', artist: '', playing: false }
    expect(nowPlayingReport(null, null)).toEqual(none)
    expect(nowPlayingReport('player', null)).toEqual(none)
    expect(nowPlayingReport(null, { title: 'T', by: 'A', playing: true })).toEqual(none)
  })
})
