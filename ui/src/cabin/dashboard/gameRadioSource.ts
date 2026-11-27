import type { GameRadioPlaying } from '../../shared/host'
import type { MediaSource } from '../../shared/media'

/** The game's own radio as Now Playing draws it (gameRadio.ts keeps what plays). */

/** What Now Playing's two lines say: a station's song (by its artist, on the station), else the station (its
 * genre under it); a song or a track by its title and artist. */
export function radioLines(radio: GameRadioPlaying): { title: string; artist: string } {
  if (radio.kind !== 'stream') return { title: radio.title, artist: radio.artist || radio.station }
  if (!radio.title) return { title: radio.station, artist: radio.genre }
  return { title: radio.title, artist: radio.artist ? `${radio.artist} · ${radio.station}` : radio.station }
}

/** The game's radio as a music source for Now Playing; `null` while it plays nothing. */
export function gameRadioSource(radio: GameRadioPlaying | null, paused: boolean): MediaSource | null {
  if (!radio) return null
  const { title, artist } = radioLines(radio)
  if (!title) return null
  return {
    id: 'cabdeck-game-radio',
    service: 'gameRadio',
    title,
    artist,
    album: '',
    artwork: null,
    status: radio.playing && !paused ? 'playing' : 'paused',
    positionMs: 0,
    positionAt: 0,
    durationMs: 0,
    controls: { playPause: false, next: false, previous: false, shuffle: false, repeat: false },
    shuffle: null,
    repeat: null,
  }
}
