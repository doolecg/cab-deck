import { useCallback, useEffect, useRef, useState } from 'react'
import { hvtMapMessage } from '../../cabin/maps/blockedMap'
import { call, readyArgs } from '../bridge'
import { useMapProgress } from '../mapProgress'
import { percent, wordsFor } from '../onboarding/words'
import { UninstallSheet } from '../pages/UninstallSheet'
import { companionWords } from '../pages/words'
import { Button, HeldBy, Note } from '../room/parts'
import { explain, gameSummary, n, useGameRunning } from '../room/room'
import { type Screen, ScreenContext } from '../room/screen'
import {
  GAME_NAMES,
  GAME_SHORT_NAMES,
  type GameCheck,
  type GameInfo,
  type GameKind,
  type InstallReport,
  type SetupState,
} from '../setup'
import { useHostStatus } from '../useHostStatus'
import { useSettings } from '../useSettings'
import '../room/room.css'
import '../companion.css'
import './slim.css'
import {
  appLogPlace,
  checkGame,
  chooseGameFolder,
  finishSetup,
  installIntoGame,
  prepareMapsAgain,
  PREVIEW_AUTO_INSTALL,
  setupState,
} from './backend'
import {
  failedFolders,
  gamesShown,
  gameTone,
  gigabytes,
  type Known,
  mapStep,
  phoneFirst,
  phoneStep,
  pluginInSomewhere,
  pluginOf,
  pluginStep,
  type PluginStep,
} from './checklist'
import { CopyButton, Detail, PhoneCard, ScreenShareSection, SecureSection, Step } from './parts'
import { APP_NAME, SLIM_WORDS as W } from './words'

/** The onboarding's English words: its error keys (`noPlugin`, `notTheGame`, `gameGone`), the install's notes and
 * the map's stages, already written (and translated, for later). */
const EN = wordsFor('en_us')
const CW = companionWords('en_us')

/** The uninstall sheet speaks to the truck screen of the old room; here there is none. */
const NO_SCREEN: Screen = {
  send() {},
  go() {},
  locate: () => Promise.resolve(null),
  ready: false,
  banner() {},
  scan() {},
  glow() {},
  cursor() {},
  reboot() {},
  powered: false,
  leaving: false,
  settling: () => 0,
}

/**
 * The PC window: one screen, a live checklist (game, screen and plugin, map, phone), each step worked out from what the
 * app says now and showing the one thing that moves it on. Nothing is "finished" here: open it any time and it
 * says how things are. Once the first three are green, the phone's link and code take the window.
 */
export function SlimApp({ openRoom }: { openRoom(section: 'screen' | 'about'): void }) {
  const status = useHostStatus()
  const running = useGameRunning()
  const [setup, setSetup] = useState<SetupState | null>(null)
  const [setupError, setSetupError] = useState<string | null>(null)
  // A game's folder chosen by hand, per game: it's shown (and installed into) instead of the one found.
  const [chosen, setChosen] = useState<Partial<Record<GameKind, GameInfo>>>({})
  const [checks, setChecks] = useState<Record<string, GameCheck>>({})
  const [checkErrors, setCheckErrors] = useState<Record<string, string>>({})
  const [reports, setReports] = useState<Record<string, InstallReport>>({})
  const [installing, setInstalling] = useState(false)
  const [installError, setInstallError] = useState<string | null>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const [rebuilding, setRebuilding] = useState(false)
  const [uninstalling, setUninstalling] = useState(false)
  const [leavingPc, setLeavingPc] = useState(false)
  const [logPlace, setLogPlace] = useState<string | null>(null)
  const asked = useRef(new Set<string>())
  const finished = useRef(false)
  const autoInstalled = useRef(false)

  const refresh = useCallback(() => {
    setupState().then(
      (next) => {
        setSetup(next)
        setSetupError(null)
      },
      (e: unknown) => setSetupError(String(e)),
    )
  }, [])
  useEffect(() => {
    refresh()
    appLogPlace().then(setLogPlace, () => setLogPlace(null))
    // Back to the window: the games read again (a game installed or moved meanwhile).
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])
  useShowWhenReady(setup !== null || setupError !== null)

  const games = setup ? gamesShown(setup, chosen) : []
  const known: Known = { checks, checkErrors, reports, outdated: setup?.outdated.map((game) => game.dir) }

  // Each game shown, checked once (read-only); again after an install into it.
  const check = useCallback((dir: string) => {
    asked.current.add(dir)
    checkGame(dir).then(
      (result) => {
        setChecks((all) => ({ ...all, [dir]: result }))
        setCheckErrors(({ [dir]: _gone, ...rest }) => rest)
      },
      (e: unknown) => setCheckErrors((all) => ({ ...all, [dir]: explain(EN, e) })),
    )
  }, [])
  const dirs = games.map((game) => game.dir).join('|')
  useEffect(() => {
    for (const dir of dirs ? dirs.split('|') : []) if (!asked.current.has(dir)) check(dir)
  }, [dirs, check])

  const gameRow = gameTone(games, known)
  const plugin = pluginStep(games, known, { installing, running })
  const pluginIn = pluginInSomewhere(games, known)
  const map = mapStep(status, pluginIn)
  const phone = phoneStep(status?.phone)
  const settings = useSettings()
  // The phone's link and code take the window once everything before them is green (an error stays a plain row).
  const hero = phoneFirst([gameRow, plugin.tone, map.tone]) && phone.view.kind === 'ready'
  const progress = useMapProgress(status)

  // The plugin in a game: setup is "finished" for the older code paths (harmless again; once a run is enough).
  useEffect(() => {
    if (!pluginIn || !setup || setup.finished || finished.current) return
    finished.current = true
    finishSetup().then(refresh, () => {
      finished.current = false
    })
  }, [pluginIn, setup, refresh])

  const install = async (administrator: boolean) => {
    setInstalling(true)
    setInstallError(null)
    try {
      for (const game of plugin.into) {
        const result = await installIntoGame(game.dir, administrator)
        setReports((all) => ({ ...all, [game.dir]: result }))
        // One that can't go on (Windows' permission, the game in use, a screen that couldn't be built) stops
        // there, its note saying why.
        if (result.plugin.state === 'installed') check(game.dir)
        if (!result.done) break
      }
      refresh()
    } catch (e) {
      setInstallError(explain(EN, e))
    } finally {
      setInstalling(false)
    }
  }

  // The preview's install states show without a click (backend.ts).
  useEffect(() => {
    if (!PREVIEW_AUTO_INSTALL || autoInstalled.current || plugin.action !== 'install' || plugin.blocked) return
    autoInstalled.current = true
    void install(false)
  })

  const pick = async () => {
    try {
      const game = await chooseGameFolder(EN.game.picker)
      if (!game) return
      setPickError(null)
      setChosen((all) => ({ ...all, [game.kind]: game }))
      // Chosen (again): checked again.
      check(game.dir)
    } catch (e) {
      setPickError(explain(EN, e))
    }
  }

  const buildAgain = () => {
    setRebuilding(true)
    prepareMapsAgain(failedFolders(status)).finally(() => setRebuilding(false))
  }

  if (!setup) return <div className="cp-blank">{setupError ?? ''}</div>

  return (
    <div className="ob cp sl" data-leaving-pc={leavingPc || undefined} data-hero={hero || undefined}>
      <header className="sl-head ob-in" style={n(0)}>
        <img src="/cabdeck.png" alt="" />
        <span>
          <b>{APP_NAME}</b>
          <span>{W.tagline}</span>
        </span>
        <Button glass small onClick={() => openRoom('screen')}>
          {W.settings}
        </Button>
      </header>

      <main className="sl-list">
        <Step
          index={1}
          title={W.game.title}
          tone={gameRow}
          summary={
            !games.length
              ? W.game.none
              : games
                  .map((game) => (games.length > 1 ? GAME_SHORT_NAMES[game.kind] : GAME_NAMES[game.kind]))
                  .join(' and ')
          }
          action={
            <Button glass={games.length > 0} small={games.length > 0} onClick={pick}>
              {games.length ? W.game.change : W.game.choose}
            </Button>
          }
        >
          {!games.length && <Detail>{W.game.noneDetail}</Detail>}
          {games.map((game) => (
            <GameLine key={game.dir} game={game} titled={games.length > 1} error={checkErrors[game.dir]} />
          ))}
          {games.some((game) => !game.version && !checkErrors[game.dir]) && (
            <Note>
              <b>{W.game.unknownVersion.title}</b> {W.game.unknownVersion.text}
            </Note>
          )}
          {pickError && <Note tone="bad">{pickError}</Note>}
        </Step>

        <Step
          index={2}
          title={W.plugin.title}
          tone={plugin.tone}
          summary={pluginSummary(games, known, plugin, installing)}
          action={
            installing ? (
              <Button busy onClick={() => {}}>
                {W.plugin.installing}
              </Button>
            ) : (
              plugin.action && (
                <Button
                  onClick={() => install(plugin.action === 'administrator')}
                  disabled={plugin.blocked}
                  small={hero}
                >
                  {plugin.action === 'administrator'
                    ? EN.install.asAdministrator
                    : plugin.outcome?.state === 'failed' || plugin.modError || installError
                      ? W.plugin.tryAgain
                      : plugin.action === 'update'
                        ? W.plugin.update
                        : W.plugin.install}
                </Button>
              )
            )
          }
        >
          {plugin.tone !== 'done' && plugin.tone !== 'later' && <Detail>{W.plugin.detail}</Detail>}
          {games.length > 1 && plugin.tone !== 'done' && plugin.tone !== 'later' && (
            <Detail>
              {games
                .map((game) => `${GAME_SHORT_NAMES[game.kind]}: ${W.plugin.states[pluginOf(game, known)]}`)
                .join(' · ')}
            </Detail>
          )}
          {plugin.into.length > 0 && running && !installing && (
            <Note>
              <b>{EN.install.closeToInstall.title}</b> {EN.install.closeToInstall.text}
            </Note>
          )}
          {plugin.outcome?.state === 'inUse' && !running && (
            <Note>
              <b>{EN.install.inUse.title}</b> {EN.install.inUse.text}
            </Note>
          )}
          {plugin.outcome?.state === 'heldBy' && <HeldBy names={plugin.outcome.names} />}
          {plugin.outcome?.state === 'needsAdministrator' && (
            <Note tone="calm">
              <b>{EN.install.needsAdministrator.title}</b> {EN.install.needsAdministrator.text}
            </Note>
          )}
          {plugin.outcome?.state === 'declined' && (
            <Note>
              <b>{EN.install.declined.title}</b> {EN.install.declined.text}
            </Note>
          )}
          {plugin.outcome?.state === 'failed' && (
            <Note tone="bad">
              <b>{EN.install.pluginFailed}</b> {explain(EN, plugin.outcome.error)}
            </Note>
          )}
          {plugin.modError && (
            <Note tone="bad">
              <b>{EN.install.modFailed}</b> {explain(EN, plugin.modError)}
            </Note>
          )}
          {plugin.problems.map(({ game, text }) => (
            <Note key={game.dir} tone="bad">
              <b>{(games.length > 1 ? GAME_SHORT_NAMES[game.kind] + ': ' : '') + EN.check.cantInstall}</b> {text}
            </Note>
          ))}
          {games
            .filter((game) => checks[game.dir]?.otherApps.includes('ymnOne'))
            .map((game) => (
              <Note key={game.dir} tone="bad">
                <b>{EN.check.otherCarPlay.title}</b> {EN.check.otherCarPlay.text}
              </Note>
            ))}
          {installError && <Note tone="bad">{installError}</Note>}
        </Step>

        <Step
          index={3}
          title={W.map.title}
          tone={map.tone}
          summary={mapSummary(map.view, progress.making)}
          action={
            map.view.kind === 'failed' && (
              <Button onClick={buildAgain} busy={rebuilding}>
                {W.map.again}
              </Button>
            )
          }
        >
          {map.view.kind === 'building' && (
            <i className="ob-bar sl-bar">
              <i style={{ width: `${progress.making * 100}%` }} />
            </i>
          )}
          {map.view.kind === 'waitingForGame' && (
            <Note>
              <b>{map.view.stopped ? W.map.stoppedNote.title : W.map.waitingForGameNote.title}</b>{' '}
              {map.view.stopped ? W.map.stoppedNote.text : W.map.waitingForGameNote.text}
            </Note>
          )}
          {map.view.kind === 'waitingForMemory' && (
            <Note>
              <b>{W.map.memoryNote.title}</b>{' '}
              {W.map.memoryNote.text
                .replace('{needed}', gigabytes(map.view.needed))
                .replace('{free}', gigabytes(map.view.free))}
            </Note>
          )}
          {map.view.kind === 'failed' && <Note tone="bad">{map.view.error}</Note>}
          {map.view.kind === 'notAllowed' && <Note tone="bad">{hvtMapMessage('en_us')}</Note>}
        </Step>

        <Step
          index={4}
          title={W.phone.title}
          tone={phone.tone}
          hero={hero}
          summary={
            phone.view.kind === 'starting'
              ? W.phone.starting
              : phone.view.kind === 'failed'
                ? W.phone.failed
                : phone.view.kind === 'noNetwork'
                  ? W.phone.noNetwork.title
                  : ''
          }
        >
          {phone.view.kind === 'ready' && (
            <PhoneCard
              url={phone.view.url}
              pairLink={phone.view.pairLink}
              code={phone.view.code}
              clients={phone.view.clients}
              firewall={phone.view.firewall}
              tailscale={phone.view.tailscale}
              hero={hero}
            />
          )}
          {phone.view.kind === 'ready' && (
            <ScreenShareSection
              on={settings.settings?.phone.screen ?? false}
              loaded={settings.settings !== null}
              change={(screen) =>
                settings.settings &&
                void settings.update({ ...settings.settings, phone: { ...settings.settings.phone, screen } })
              }
            />
          )}
          {phone.view.kind === 'ready' && (
            <SecureSection
              on={settings.settings?.phone.secure ?? false}
              loaded={settings.settings !== null}
              change={(secure) =>
                settings.settings &&
                void settings.update({ ...settings.settings, phone: { ...settings.settings.phone, secure } })
              }
              secure={phone.view.secure}
              hero={hero}
            />
          )}
          {phone.view.kind === 'failed' && <Note tone="bad">{phone.view.error}</Note>}
          {phone.view.kind === 'noNetwork' && <Note>{W.phone.noNetwork.text}</Note>}
        </Step>
      </main>

      <footer className="sl-foot">
        <span className="sl-connected" data-on={status?.gameConnected || undefined}>
          <i />
          {status?.gameConnected ? W.footer.connected : W.footer.waiting}
        </span>
        <span className="sl-foot-links">
          <button type="button" className="sl-link" onClick={() => openRoom('about')}>
            {W.aboutCredits}
          </button>
          {logPlace && <CopyButton text={logPlace} label={W.footer.logs} small />}
          <button type="button" className="sl-link" data-danger onClick={() => setUninstalling(true)}>
            {W.footer.uninstall}
          </button>
        </span>
      </footer>

      {uninstalling && (
        <ScreenContext.Provider value={NO_SCREEN}>
          <UninstallSheet cw={CW} close={() => setUninstalling(false)} farewell={() => setLeavingPc(true)} />
        </ScreenContext.Provider>
      )}
    </div>
  )
}

/** One game: its version and where it was found, its folder; or why it can't be used. */
function GameLine({ game, titled, error }: { game: GameInfo; titled: boolean; error?: string }) {
  if (error) {
    return (
      <Note tone="bad">
        {titled && <b>{GAME_NAMES[game.kind]}: </b>}
        {error}
      </Note>
    )
  }
  const summary = gameSummary(EN, game) + (game.version && !game.tested ? ` (${W.game.untested})` : '')
  return (
    <Detail title={game.dir}>
      {titled && <b>{GAME_SHORT_NAMES[game.kind]} </b>}
      {summary}
      <span className="sl-dir">{game.dir}</span>
    </Detail>
  )
}

function pluginSummary(games: GameInfo[], known: Known, step: PluginStep, installing: boolean): string {
  const tone = step.tone
  if (installing) return W.plugin.installing
  if (step.problems.length) return W.plugin.cantInstall
  if (tone === 'later') return W.plugin.later
  if (tone === 'busy') return W.plugin.checking
  if (tone === 'done') {
    const into = games.filter((game) => pluginOf(game, known) === 'current')
    return games.length > 1
      ? `${W.plugin.installed} · ${into.map((game) => GAME_SHORT_NAMES[game.kind]).join(' and ')}`
      : W.plugin.installed
  }
  return games.some((game) => pluginOf(game, known) === 'missing') ? W.plugin.missing : W.plugin.different
}

/** `making`: the map being made's own progress (the played profile's, or another's once that's ready). */
function mapSummary(view: ReturnType<typeof mapStep>['view'], making: number): string {
  switch (view.kind) {
    case 'later':
      return W.map.later
    case 'starting':
      return W.map.starting
    case 'building':
      return `${EN.map.stages[view.stage].now} · ${percent(EN, making)}`
    case 'waitingForGame':
      return W.map.waitingForGame
    case 'waitingForMemory':
      return W.map.waitingForMemory
    case 'ready':
      return view.othersBuilding ? W.map.readyOthers.replace('{percent}', percent(EN, making)) : W.map.ready
    case 'failed':
      return W.map.failed
    case 'notAllowed':
      return W.map.notAllowed
  }
}

/** The window starts hidden (so it never shows blank while this page loads): it shows once `ready`, after the
 * page has painted (as the old companion did). */
function useShowWhenReady(ready: boolean) {
  useEffect(() => {
    if (!ready) return
    // Two frames: the first screen is laid out, then painted.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        call('companion_ready', readyArgs()).catch((error: unknown) =>
          console.error('The window could not be shown', error),
        )
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [ready])
}
