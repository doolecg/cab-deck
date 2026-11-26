import { useEffect, useState } from 'react'
import { appVersion } from '../bridge'
import { Button, Group, Panel, Row } from '../room/parts'
import { banner } from '../room/room'
import { GLOW, useScreenAt } from '../room/screen'
import { type Looked, lookForUpdate, openReleases, updateRow } from '../update'
import { GAME_NAMES, type GameInfo } from '../setup'
import { appLogPlace, type HostStatus } from '../useHostStatus'
import { type PageProps, screenState } from './page'
import { FORK_SOURCE_URL, SLIM_WORDS, WESTPLAY_SOURCE_URL } from '../slim/words'

/** How long the screen says the report was copied. */
const COPIED_MS = 3200

/**
 * Cab Deck itself: its version and whether there's an update (looked for as the page opens; one found opens
 * its sheet), and the live details of Cab Deck and the game for when something isn't
 * right, with a report of them to copy for whoever helps, and where the logs are (app.log in Cab Deck's own
 * folder where Documents refused it). On the room's screen, the Dashboard; a banner says when the report's
 * copied.
 */
export function About({ status, setup, cw, update, showUpdate }: PageProps) {
  const w = cw.about
  const [version, setVersion] = useState('')
  const [copied, setCopied] = useState(false)
  // What looking again came to (null: not yet, or it couldn't look).
  const [looked, setLooked] = useState<Looked | null>(null)
  const [lookDone, setLookDone] = useState(false)
  // Where this run's app.log is; null if it couldn't be made anywhere.
  const [appLog, setAppLog] = useState<string | null>(null)
  useEffect(() => {
    appVersion().then(setVersion, () => setVersion(''))
    appLogPlace().then(setAppLog, () => setAppLog(null))
    lookForUpdate().then(
      (found) => {
        setLooked(found)
        setLookDone(true)
      },
      () => setLookDone(true),
    )
  }, [])
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS)
    return () => window.clearTimeout(timer)
  }, [copied])
  // A look that couldn't be made (it failed) is no answer either: the releases page is the way to look.
  const row = updateRow(update, lookDone ? (looked ?? { feed: false, offer: null }) : null)
  useScreenAt('dashboard', GLOW.dashboard, copied ? banner(w.copied) : null)

  const copy = () => {
    const text = report(version, status, setup.games, appLog)
    navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      (error: unknown) => console.error('The report could not be copied', error),
    )
  }

  return (
    <Panel
      place="page"
      title={w.title}
      sub={w.sub}
      action={
        <Button glass onClick={copy}>
          {w.copy}
        </Button>
      }
    >
      <Group place={4}>
        <Row title={w.version} value={version} />
        {row === 'available' && update ? (
          <Row
            title={cw.update.row}
            value={cw.update.available.replace('{version}', update.version)}
            link
            onClick={showUpdate}
          />
        ) : row === 'upToDate' ? (
          <Row title={cw.update.row} value={cw.update.upToDate} />
        ) : row === 'check' ? (
          // No release feed: nothing was looked at, so no claim of being up to date.
          <Row title={cw.update.row} value={cw.update.check} link onClick={() => void openReleases()} />
        ) : (
          <Row title={cw.update.row} />
        )}
      </Group>
      <Credits />
      <Group title={w.diagnostics} place={7}>
        <Row
          title={w.frames}
          value={status?.screenDrawing ? w.perSecond.replace('{n}', String(status.framesPerSecond)) : '—'}
        />
        <Row title={w.dropped} value={status ? String(status.droppedTotal) : '—'} />
        <Row title={w.cabGpu} detail={status?.cabAdapter ?? '—'} />
        <Row title={w.gameGpu} detail={status?.gameAdapter ?? w.waitingForGame} />
        <Row title={w.webview} value={status?.webviewVersion || '—'} />
        <Row title={w.log} detail="Documents\CabDeck\logs\plugin.log" />
        <Row title={w.appLog} detail={appLog ?? '—'} />
      </Group>
    </Panel>
  )
}

/** Who this is built on and under what: the fork notice the GPL asks for (words in slim/words.ts, English). */
function Credits() {
  const c = SLIM_WORDS.credits
  return (
    <Group title={c.title} place={5}>
      <Row title={c.forkTitle} detail={c.fork} wrap />
      <Row title={c.licenceTitle} detail={c.licence} wrap />
      <Row title={c.originalSourceTitle} detail={WESTPLAY_SOURCE_URL} />
      {FORK_SOURCE_URL && <Row title={c.forkSourceTitle} detail={FORK_SOURCE_URL} />}
      <Row title={c.tabletTitle} detail={c.tablet} wrap />
      <Row title={c.othersTitle} detail={c.others} wrap />
    </Group>
  )
}

/** The report to copy: plain facts, in English (for whoever helps), nothing of the player's accounts. */
function report(version: string, status: HostStatus | null, games: GameInfo[], appLog: string | null): string {
  return [
    `Cab Deck ${version}`,
    ...(games.length
      ? games.map((game) => `Game: ${GAME_NAMES[game.kind]} ${game.version ?? 'unknown'} (${game.dir})`)
      : ['Game: none set up']),
    `State: ${screenState(status)}`,
    `Engine: ${status?.error ? `stopped: ${status.error}` : status ? 'running' : 'starting'}`,
    `Game connected: ${status?.gameConnected ? (status.game ? GAME_NAMES[status.game] : 'yes') : 'no'}`,
    `Screen drawing: ${status?.screenDrawing ? `yes, ${status.framesPerSecond} fps` : 'no'}`,
    `Dropped frames: ${status?.droppedTotal ?? '—'}`,
    `GPU: ${status?.cabAdapter ?? '—'} (game: ${status?.gameAdapter ?? '—'}; all: ${
      status?.adapters.map((adapter) => adapter.name).join(', ') || '—'
    })`,
    `WebView2: ${status?.webviewVersion || '—'}`,
    `Map: ${status?.map.state ?? 'unknown'}`,
    `App log: ${appLog ?? 'not written'}`,
    `Windows: ${navigator.userAgent}`,
  ].join('\n')
}
