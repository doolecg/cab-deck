import { useEffect } from 'react'
import { postToHost } from '../../shared/host'
import { nowPlayingReport } from './nowPlayingReport'
import { useNowPlaying, useNowPlayingTrack } from './useNowPlaying'

/** Tells the host what Now Playing shows (the player, the song, whether it plays) whenever that changes, and once as
 * the page loads, for the phones' music row (crates/host phone_media.rs keeps it for a phone that connects later). */
export function useReportNowPlaying(): void {
  const { showing } = useNowPlaying()
  const track = useNowPlayingTrack()
  const { source, title, artist, playing } = nowPlayingReport(showing, track)
  useEffect(() => postToHost({ type: 'nowPlaying', source, title, artist, playing }), [source, title, artist, playing])
}
