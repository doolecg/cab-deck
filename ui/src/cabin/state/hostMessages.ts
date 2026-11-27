import { subscribeHostMessages, postToHost, type HostMessage } from '../../shared/host'
import {
  receiveAnswer as receiveAppleMusicAnswer,
  receivePlayback as receiveAppleMusicPlayback,
  useAppleMusic,
} from '../apps/music/appleMusic'
import {
  receiveAnswer as receiveSpotifyAnswer,
  receivePlayback,
  receiveState as receiveSpotifyState,
} from '../apps/spotify/spotify'
import { receiveAnswer, receiveState, useYouTube } from '../apps/youtube/youtube'
import { receiveFolder, receivePlayback as receivePlayerPlayback } from '../apps/player/player'
import { receiveGameRadio } from '../dashboard/gameRadio'
import {
  receiveClosed as receiveSafariClosed,
  receiveDialog as receiveSafariDialog,
  receiveLetGo as receiveSafariLetGo,
  receiveNoDownload as receiveSafariNoDownload,
  receiveOpened as receiveSafariOpened,
  receivePicture as receiveSafariPicture,
  receivePlaying as receiveSafariPlaying,
  receiveTab as receiveSafariTab,
} from '../apps/safari/safari'
import {
  receiveAnswer as receiveYouTubeMusicAnswer,
  receivePlayback as receiveYouTubeMusicPlayback,
  receiveState as receiveYouTubeMusicState,
} from '../apps/youtubeMusic/youtubeMusic'
import { useKeyboard } from '../keyboard/store'
import { receiveLiveMessage } from './liveMessages'
import { useCabin } from './store'

/**
 * Feeds host messages into the stores, and tells the host whether Cab Deck is open on the truck's screen
 * (as the page connects, and whenever it opens or closes). Returns the unsubscribe function; call once at
 * startup. The power sequence follows the truck's electrics (and only changes when they change).
 */
export function connectHost(now: () => number = () => performance.now()): () => void {
  const stopMessages = subscribeHostMessages(receiveHostMessage(now))
  const report = () => postToHost({ type: 'cabdeck', open: !useCabin.getState().truckScreen })
  report()
  // The screen's brightness, for the host to scale the frame's light by: as the page connects, and as it changes.
  const reportBrightness = () => postToHost({ type: 'brightness', level: useCabin.getState().brightness })
  reportBrightness()
  const stopReports = useCabin.subscribe((state, previous) => {
    if (state.truckScreen !== previous.truckScreen) report()
    if (state.brightness !== previous.brightness) reportBrightness()
  })
  // The field selected, for the player's own keyboard to type into (the host passes it to the game plugin).
  const reportSelection = () => postToHost({ type: 'typing', selection: useKeyboard.getState().selection })
  reportSelection()
  const stopSelections = useKeyboard.subscribe((state, previous) => {
    if (state.selection !== previous.selection) reportSelection()
  })
  return () => {
    stopMessages()
    stopReports()
    stopSelections()
  }
}

export function receiveHostMessage(now: () => number): (message: HostMessage) => void {
  return (message) => {
    if (receiveLiveMessage(message, now)) return
    switch (message.type) {
      case 'typed':
        for (const event of message.events) useKeyboard.getState().typed(event)
        break
      case 'typingState':
        useKeyboard.setState({ physical: message.state })
        break
      case 'youtube':
        receiveState(message.state)
        break
      case 'youtubeAccount':
        useYouTube.setState({ account: { signedIn: message.signedIn, avatar: message.avatar } })
        break
      case 'youtubeSignIn':
        useYouTube.setState({ signingIn: message.open })
        break
      case 'spotify':
        receiveSpotifyState(message.signedIn, message.playing, message.signingIn)
        break
      case 'spotifyAnswer':
        receiveSpotifyAnswer(message)
        break
      case 'spotifyPlayback':
        receivePlayback(message.playback)
        break
      case 'appleMusic':
        useAppleMusic.setState({
          signedIn: message.signedIn,
          playing: message.playing,
          signingIn: message.signingIn,
          avatar: message.avatar,
        })
        break
      case 'appleMusicAnswer':
        receiveAppleMusicAnswer(message)
        break
      case 'appleMusicPlayback':
        receiveAppleMusicPlayback(message.playback)
        break
      case 'musicFolder':
        receiveFolder(message.folder, message.songs)
        break
      case 'playerPlayback':
        receivePlayerPlayback(message.playback)
        break
      case 'gameRadio':
        receiveGameRadio(message.radio)
        break
      case 'safariTab':
        receiveSafariTab(message.tab, message.state)
        break
      case 'safariOpened':
        receiveSafariOpened(message.tab, message.opener)
        break
      case 'safariClosed':
        receiveSafariClosed(message.tab)
        break
      case 'safariLetGo':
        receiveSafariLetGo(message.tab)
        break
      case 'safariDialog':
        receiveSafariDialog(message.tab, message.dialog)
        break
      case 'safariPicture':
        receiveSafariPicture(message.tab, message.version)
        break
      case 'safariNoDownload':
        receiveSafariNoDownload()
        break
      case 'safariPlaying':
        receiveSafariPlaying(message.playing)
        break
      case 'youtubeMusic':
        receiveYouTubeMusicState(message)
        break
      case 'youtubeMusicAnswer':
        receiveYouTubeMusicAnswer(message)
        break
      case 'youtubeMusicPlayback':
        receiveYouTubeMusicPlayback(message.playback)
        break
      case 'youtubeAnswer': {
        const { type: _, id, ...answer } = message
        receiveAnswer(id, answer)
        break
      }
    }
  }
}
