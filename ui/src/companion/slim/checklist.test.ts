import { describe, expect, it } from 'vitest'
import type { GameCheck, GameInfo, InstallReport, SetupState } from '../setup'
import type { HostStatus, MapStatus, PhoneStatus } from '../useHostStatus'
import {
  codeGroups,
  failedFolders,
  firewallNote,
  gamesShown,
  gameTone,
  gigabytes,
  type Known,
  mapStep,
  pairingLink,
  phoneFirst,
  phoneStep,
  pluginInSomewhere,
  pluginOf,
  pluginStep,
  tailscaleNote,
} from './checklist'

const ETS2: GameInfo = { kind: 'ets2', dir: 'C:\\ets2', foundBy: 'steam', version: '1.61', tested: true, dlcs: 3 }
const ATS: GameInfo = { kind: 'ats', dir: 'C:\\ats', foundBy: 'steam', version: '1.61', tested: true, dlcs: 2 }
const OTHER_ETS2: GameInfo = { ...ETS2, dir: 'D:\\ets2', foundBy: 'chosen' }

const setup = (games: GameInfo[], found: GameInfo[]): SetupState => ({
  finished: false,
  game: games[0] ?? null,
  games,
  found,
  updated: false,
  outdated: [],
  gameRunning: false,
  language: null,
})

const check = (game: GameInfo, plugin: GameCheck['plugin']): GameCheck => ({
  game,
  dlcs: 0,
  mapDlcs: [],
  profiles: [],
  trucks: [],
  modProblem: null,
  plugin,
  otherApps: [],
})

const noMod = (game: GameInfo, plugin: GameCheck['plugin']): GameCheck => ({
  ...check(game, plugin),
  modProblem: 'The screen mod can’t be built.',
})

const report = (plugin: InstallReport['plugin']): InstallReport => ({
  plugin,
  modError: null,
  done: plugin.state === 'installed',
})

const known = (partial: Partial<Known> = {}): Known => ({ checks: {}, checkErrors: {}, reports: {}, ...partial })

const status = (map: MapStatus, others: MapStatus[] = []): HostStatus =>
  ({
    map,
    profileMaps: others.map((each, at) => ({ game: 'ets2', dir: `p${at}`, folder: `f${at}`, status: each })),
    gameConnected: false,
  }) as HostStatus

describe('gamesShown', () => {
  it('shows one install per game: chosen, else set up, else found', () => {
    expect(gamesShown(setup([], []), {})).toEqual([])
    expect(gamesShown(setup([], [ETS2, ATS]), {})).toEqual([ETS2, ATS])
    expect(gamesShown(setup([OTHER_ETS2], [ETS2]), {})).toEqual([OTHER_ETS2])
    expect(gamesShown(setup([ETS2], [ETS2]), { ets2: OTHER_ETS2 })).toEqual([OTHER_ETS2])
  })
})

describe('the game row', () => {
  it('asks for a folder with none, checks, then is done', () => {
    expect(gameTone([], known())).toBe('todo')
    expect(gameTone([ETS2], known())).toBe('busy')
    expect(gameTone([ETS2], known({ checks: { [ETS2.dir]: check(ETS2, 'missing') } }))).toBe('done')
  })

  it('is a problem when a check fails, and leaves the screen mod’s problem to the plugin row', () => {
    expect(gameTone([ETS2], known({ checkErrors: { [ETS2.dir]: 'gameGone' } }))).toBe('problem')
    expect(gameTone([ETS2], known({ checks: { [ETS2.dir]: check(ETS2, 'current') } }))).toBe('done')
  })
})

describe('the plugin row', () => {
  const idle = { installing: false, running: false }

  it('waits for a game first', () => {
    expect(pluginStep([], known(), idle)).toMatchObject({ tone: 'later', action: null })
  })

  it('is busy while the games are checked or it installs', () => {
    expect(pluginStep([ETS2], known(), idle).tone).toBe('busy')
    const missing = known({ checks: { [ETS2.dir]: check(ETS2, 'missing') } })
    expect(pluginStep([ETS2], missing, { installing: true, running: false })).toMatchObject({
      tone: 'busy',
      action: null,
    })
  })

  it('offers Install when missing and Update when only different', () => {
    const missing = known({ checks: { [ETS2.dir]: check(ETS2, 'missing') } })
    expect(pluginStep([ETS2], missing, idle)).toMatchObject({ tone: 'todo', action: 'install', into: [ETS2] })
    const different = known({ checks: { [ETS2.dir]: check(ETS2, 'different') } })
    expect(pluginStep([ETS2], different, idle)).toMatchObject({ tone: 'todo', action: 'update' })
  })

  it('installs only where it is needed, with two games', () => {
    const mixed = known({ checks: { [ETS2.dir]: check(ETS2, 'current'), [ATS.dir]: check(ATS, 'missing') } })
    expect(pluginStep([ETS2, ATS], mixed, idle)).toMatchObject({ action: 'install', into: [ATS] })
  })

  it('is done once installed, the report counting before the next check', () => {
    const current = known({ checks: { [ETS2.dir]: check(ETS2, 'current') } })
    expect(pluginStep([ETS2], current, idle)).toMatchObject({ tone: 'done', action: null })
    const justInstalled = known({
      checks: { [ETS2.dir]: check(ETS2, 'missing') },
      reports: { [ETS2.dir]: report({ state: 'installed' }) },
    })
    expect(pluginOf(ETS2, justInstalled)).toBe('current')
    expect(pluginStep([ETS2], justInstalled, idle).tone).toBe('done')
    expect(pluginInSomewhere([ETS2], justInstalled)).toBe(true)
  })

  it('asks for administrator after Windows needs it or the player declined', () => {
    for (const plugin of [{ state: 'needsAdministrator' }, { state: 'declined' }] as const) {
      const asked = known({
        checks: { [ETS2.dir]: check(ETS2, 'missing') },
        reports: { [ETS2.dir]: report(plugin) },
      })
      expect(pluginStep([ETS2], asked, idle)).toMatchObject({ tone: 'todo', action: 'administrator', outcome: plugin })
    }
  })

  it('shows a failure, noPlugin included, as a problem to try again', () => {
    const failed = known({
      checks: { [ETS2.dir]: check(ETS2, 'missing') },
      reports: { [ETS2.dir]: report({ state: 'failed', error: 'noPlugin' }) },
    })
    expect(pluginStep([ETS2], failed, idle)).toMatchObject({
      tone: 'problem',
      action: 'install',
      outcome: { state: 'failed', error: 'noPlugin' },
    })
  })

  it('waits while the game runs (or before it is known), and is blocked', () => {
    const missing = known({ checks: { [ETS2.dir]: check(ETS2, 'missing') } })
    expect(pluginStep([ETS2], missing, { installing: false, running: true })).toMatchObject({
      tone: 'waiting',
      blocked: true,
    })
    expect(pluginStep([ETS2], missing, { installing: false, running: null }).blocked).toBe(true)
    expect(pluginStep([ETS2], missing, idle).blocked).toBe(false)
  })

  it('leaves out a game that can’t be used', () => {
    const one = known({ checks: { [ATS.dir]: check(ATS, 'current') }, checkErrors: { [ETS2.dir]: 'gameGone' } })
    expect(pluginStep([ETS2, ATS], one, idle)).toMatchObject({ tone: 'done', into: [] })
  })
})

describe('the screen and plugin row, with the screen mod', () => {
  const idle = { installing: false, running: false }

  it('says the plugin is different when Cab Deck was updated since it went in', () => {
    const current = known({ checks: { [ETS2.dir]: check(ETS2, 'current') }, outdated: [ETS2.dir] })
    expect(pluginOf(ETS2, current)).toBe('different')
    expect(pluginStep([ETS2], current, idle)).toMatchObject({ tone: 'todo', action: 'update', into: [ETS2] })
    // Not outdated: current.
    expect(pluginOf(ETS2, known({ checks: { [ETS2.dir]: check(ETS2, 'current') }, outdated: [ATS.dir] }))).toBe(
      'current',
    )
  })

  it('counts a fresh install at once, outdated or not', () => {
    const fresh = known({
      checks: { [ETS2.dir]: check(ETS2, 'current') },
      outdated: [ETS2.dir],
      reports: { [ETS2.dir]: report({ state: 'installed' }) },
    })
    expect(pluginOf(ETS2, fresh)).toBe('current')
    expect(pluginStep([ETS2], fresh, idle).tone).toBe('done')
  })

  it('blocks an install into a game whose screen mod can’t be built', () => {
    const stuck = known({ checks: { [ETS2.dir]: noMod(ETS2, 'missing') } })
    const step = pluginStep([ETS2], stuck, idle)
    expect(step).toMatchObject({ tone: 'problem', action: null, into: [] })
    expect(step.problems).toEqual([{ game: ETS2, text: 'The screen mod can’t be built.' }])
  })

  it('still installs into the other game when one can’t', () => {
    const mixed = known({ checks: { [ETS2.dir]: noMod(ETS2, 'missing'), [ATS.dir]: check(ATS, 'missing') } })
    expect(pluginStep([ETS2, ATS], mixed, idle)).toMatchObject({ tone: 'problem', action: 'install', into: [ATS] })
  })

  it('shows the screen mod’s error after a plugin that went in, to try again', () => {
    const failed = known({
      checks: { [ETS2.dir]: check(ETS2, 'missing') },
      reports: { [ETS2.dir]: { plugin: { state: 'installed' }, modError: 'modFailed', done: false } },
    })
    expect(pluginOf(ETS2, failed)).toBe('different')
    expect(pluginStep([ETS2], failed, idle)).toMatchObject({
      tone: 'problem',
      action: 'update',
      modError: 'modFailed',
      outcome: null,
    })
    // The plugin is in, but the screen isn't: not yet "set up".
    expect(pluginInSomewhere([ETS2], failed)).toBe(false)
  })
})

describe('the map row', () => {
  it('waits for the plugin, then starts', () => {
    expect(mapStep(null, false).tone).toBe('later')
    expect(mapStep(status({ state: 'noGame' }), false).tone).toBe('later')
    expect(mapStep(status({ state: 'noGame' }), true)).toEqual({ tone: 'busy', view: { kind: 'starting' } })
    expect(mapStep(status({ state: 'unknown' }), true).view.kind).toBe('starting')
  })

  it('follows the host', () => {
    expect(mapStep(status({ state: 'building', done: 0.4, stage: 'drawing' }), true)).toEqual({
      tone: 'busy',
      view: { kind: 'building', stage: 'drawing' },
    })
    expect(mapStep(status({ state: 'waitingForGame', stopped: true }), true)).toEqual({
      tone: 'waiting',
      view: { kind: 'waitingForGame', stopped: true },
    })
    expect(mapStep(status({ state: 'waitingForMemory', needed: 2, free: 1 }), true).tone).toBe('waiting')
    expect(mapStep(status({ state: 'failed', error: 'x', outOfMemory: false }), true)).toEqual({
      tone: 'problem',
      view: { kind: 'failed', error: 'x' },
    })
    expect(mapStep(status({ state: 'notAllowed' }), true).tone).toBe('problem')
  })

  it('is ready, saying when other profiles’ maps are still being made', () => {
    expect(mapStep(status({ state: 'ready' }, [{ state: 'ready' }]), true)).toEqual({
      tone: 'done',
      view: { kind: 'ready', othersBuilding: false },
    })
    const others = status({ state: 'ready' }, [{ state: 'ready' }, { state: 'building', done: 0.2, stage: 'tiles' }])
    expect(mapStep(others, true).view).toEqual({ kind: 'ready', othersBuilding: true })
  })

  it('builds again the failed maps, or every one', () => {
    expect(
      failedFolders(
        status({ state: 'failed', error: 'x', outOfMemory: false }, [
          { state: 'ready' },
          { state: 'failed', error: 'x', outOfMemory: false },
        ]),
      ),
    ).toEqual(['f1'])
    expect(failedFolders(status({ state: 'failed', error: 'x', outOfMemory: false }))).toBeUndefined()
  })
})

describe('the phone row', () => {
  const phone = (change: Partial<PhoneStatus>): PhoneStatus => ({
    url: 'http://192.168.0.113:8765',
    tailscaleUrl: null,
    secureUrl: null,
    secureError: null,
    code: '482913',
    clients: 0,
    error: null,
    firewall: 'open',
    ...change,
  })

  it('is starting until the host says', () => {
    expect(phoneStep(null).view.kind).toBe('starting')
    expect(phoneStep(undefined).view.kind).toBe('starting')
  })

  it('shows the link and code', () => {
    expect(phoneStep(phone({ clients: 1 }))).toEqual({
      tone: 'done',
      view: {
        kind: 'ready',
        url: 'http://192.168.0.113:8765',
        pairLink: 'http://192.168.0.113:8765/#pair=482913',
        code: '482913',
        clients: 1,
        firewall: 'open',
        tailscale: null,
        secure: {
          url: null,
          pairLink: null,
          certificateLink: 'http://192.168.0.113:8765/cab-deck.crt',
          error: null,
        },
      },
    })
  })

  it('links the https address, paired there again, and the certificate over http', () => {
    const view = phoneStep(phone({ secureUrl: 'https://192.168.0.113:8765' })).view
    expect(view.kind === 'ready' && view.secure).toEqual({
      url: 'https://192.168.0.113:8765',
      pairLink: 'https://192.168.0.113:8765/#pair=482913',
      certificateLink: 'http://192.168.0.113:8765/cab-deck.crt',
      error: null,
    })
  })

  it('says why https did not start', () => {
    const view = phoneStep(phone({ secureError: 'no key' })).view
    expect(view.kind === 'ready' && view.secure.error).toBe('no key')
    expect(view.kind === 'ready' && view.secure.url).toBeNull()
  })

  it('carries the firewall’s state to the row', () => {
    const view = phoneStep(phone({ firewall: 'publicNetwork' })).view
    expect(view.kind === 'ready' && view.firewall).toBe('publicNetwork')
  })

  it('shows the Tailscale address as a second place, paired with the same code', () => {
    const view = phoneStep(phone({ tailscaleUrl: 'http://100.101.102.103:8765', tailscaleFirewall: 'noRule' })).view
    expect(view.kind === 'ready' && view.tailscale).toEqual({
      url: 'http://100.101.102.103:8765',
      pairLink: 'http://100.101.102.103:8765/#pair=482913',
      firewall: 'noRule',
    })
    // An address with no word on its firewall yet is not known.
    const unknown = phoneStep(phone({ tailscaleUrl: 'http://100.101.102.103:8765' })).view
    expect(unknown.kind === 'ready' && unknown.tailscale?.firewall).toBe('unknown')
  })

  it('says the Tailscale rule is missing only while no phone is connected', () => {
    expect(tailscaleNote('noRule', 0)).toBe('tailscaleNoRule')
    expect(tailscaleNote('noRule', 1)).toBeNull()
    expect(tailscaleNote('open', 0)).toBeNull()
    expect(tailscaleNote('unknown', 0)).toBeNull()
  })

  it('puts the code in the QR link’s fragment, and leaves the link alone when there is no code', () => {
    expect(pairingLink('http://192.168.0.113:8765', '482913')).toBe('http://192.168.0.113:8765/#pair=482913')
    expect(pairingLink('http://192.168.0.113:8765/', '482913')).toBe('http://192.168.0.113:8765/#pair=482913')
    expect(pairingLink('http://192.168.0.113:8765', '')).toBe('http://192.168.0.113:8765')
    expect(pairingLink('http://192.168.0.113:8765', '4829')).toBe('http://192.168.0.113:8765')
    expect(pairingLink('http://192.168.0.113:8765', '48291a')).toBe('http://192.168.0.113:8765')
  })

  it('says what Windows Firewall is doing only while no phone is connected', () => {
    expect(firewallNote('noRule', 0)).toBe('noRule')
    expect(firewallNote('blocked', 0)).toBe('blocked')
    expect(firewallNote('publicNetwork', 0)).toBe('publicNetwork')
    expect(firewallNote('open', 0)).toBeNull()
    expect(firewallNote('unknown', 0)).toBeNull()
    expect(firewallNote('noRule', 1)).toBeNull()
    expect(firewallNote('blocked', 3)).toBeNull()
  })

  it('shows the server’s error, or that no home network was found', () => {
    expect(phoneStep(phone({ url: null, code: '', error: 'Port 8765 is in use' }))).toEqual({
      tone: 'problem',
      view: { kind: 'failed', error: 'Port 8765 is in use' },
    })
    expect(phoneStep(phone({ url: null })).view.kind).toBe('noNetwork')
  })

  it('reads the code in two groups of three', () => {
    expect(codeGroups('482913')).toEqual(['482', '913'])
    expect(codeGroups('')).toEqual([])
    expect(codeGroups('1234')).toEqual(['1234'])
  })

  it('comes first once the steps before it are all green', () => {
    expect(phoneFirst(['done', 'done', 'done'])).toBe(true)
    expect(phoneFirst(['done', 'done', 'busy'])).toBe(false)
  })
})

it('says memory in gigabytes', () => {
  expect(gigabytes(3_500_000_000)).toBe('3.5 GB')
  expect(gigabytes(2_000_000_000)).toBe('2 GB')
})
