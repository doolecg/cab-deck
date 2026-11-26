import { afterEach, describe, expect, it } from 'vitest'
import {
  mediaBody,
  SOURCE_COLOURS,
  SOURCE_NAMES,
  setNowPlaying,
  toggleMusicRow,
  useMusicRow,
  useNowPlayingState,
} from './media'

describe('the phone music row', () => {
  afterEach(() => {
    useNowPlayingState.setState({ now: null })
    useMusicRow.setState({ open: false })
  })

  it('sends the three actions by the names the host reads', () => {
    expect(mediaBody('playPause')).toBe('{"action":"playPause"}')
    expect(mediaBody('next')).toBe('{"action":"next"}')
    expect(mediaBody('previous')).toBe('{"action":"previous"}')
  })

  it('keeps what plays, and nothing when the cab says no player', () => {
    setNowPlaying({ type: 'nowPlaying', source: 'spotify', title: 'T', artist: 'A', playing: true })
    expect(useNowPlayingState.getState().now?.title).toBe('T')
    setNowPlaying({ type: 'nowPlaying', source: null, title: '', artist: '', playing: false })
    expect(useNowPlayingState.getState().now).toBeNull()
  })

  it('opens and closes the row', () => {
    toggleMusicRow()
    expect(useMusicRow.getState().open).toBe(true)
    toggleMusicRow()
    expect(useMusicRow.getState().open).toBe(false)
  })

  it('names and colours every player', () => {
    expect(Object.keys(SOURCE_NAMES).sort()).toEqual(Object.keys(SOURCE_COLOURS).sort())
  })
})
