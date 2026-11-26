import type { PageMessage } from '../../shared/host'

export type Report = Extract<PageMessage, { type: 'nowPlaying' }>

/** The message for what Now Playing shows (`source` `null`, and `track` `null`: nothing). */
export function nowPlayingReport(
  source: Report['source'],
  track: { title: string; by: string; playing: boolean } | null,
): Report {
  if (!source || !track) return { type: 'nowPlaying', source: null, title: '', artist: '', playing: false }
  return { type: 'nowPlaying', source, title: track.title, artist: track.by, playing: track.playing }
}
