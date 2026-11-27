import { describe, expect, it } from 'vitest'
import type { GameRadioPlaying } from '../../shared/host'
import { gameRadioSource, radioLines } from './gameRadioSource'

const stream: GameRadioPlaying = {
  kind: 'stream',
  station: 'Smooth Chill',
  genre: 'Chill',
  title: '',
  artist: '',
  playing: true,
}

describe('the game radio in Now Playing', () => {
  it('shows a station without a song by its name and genre', () => {
    expect(radioLines(stream)).toEqual({ title: 'Smooth Chill', artist: 'Chill' })
  })

  it("shows a station's song with its artist and the station", () => {
    expect(radioLines({ ...stream, title: 'Kerala', artist: 'Bonobo' })).toEqual({
      title: 'Kerala',
      artist: 'Bonobo · Smooth Chill',
    })
    expect(radioLines({ ...stream, title: 'News at nine' })).toEqual({ title: 'News at nine', artist: 'Smooth Chill' })
  })

  it("shows a music folder's song by its title and artist", () => {
    const song: GameRadioPlaying = { ...stream, kind: 'song', station: '', title: 'Porcelain', artist: 'Moby' }
    expect(radioLines(song)).toEqual({ title: 'Porcelain', artist: 'Moby' })
  })

  it('has no controls, and is paused while the game is', () => {
    const source = gameRadioSource(stream, false)
    expect(source?.status).toBe('playing')
    expect(source?.controls).toEqual({ playPause: false, next: false, previous: false, shuffle: false, repeat: false })
    expect(gameRadioSource(stream, true)?.status).toBe('paused')
    expect(gameRadioSource({ ...stream, playing: false }, false)?.status).toBe('paused')
  })

  it('is nothing with nothing to show', () => {
    expect(gameRadioSource(null, false)).toBeNull()
    expect(gameRadioSource({ ...stream, station: '' }, false)).toBeNull()
  })
})
