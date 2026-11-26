// Types only: setup.ts's values pull in the app's bridge, which reads the page's address as it loads.
import type { GameCheck, GameInfo, GameKind, InstallReport, PluginOutcome, SetupState } from '../setup'
import type { Firewall, HostStatus, MapStage, PhoneStatus, TailscaleFirewall } from '../useHostStatus'

/** The games, in the order the window lists them (setup.ts `GAME_KINDS`). */
const GAME_KINDS: GameKind[] = ['ets2', 'ats']

/*
 * The slim window's checklist, worked out from what the app says each time: no step is ever "finished" by the
 * window itself, so nothing can get stuck. Pure, so it's tested on its own (checklist.test.ts).
 */

/** A step as its row shows it: done (green), to do (its action waiting), working, waiting on the player or the
 * PC (the game open, memory), a problem, or not yet (a step before it isn't done). */
export type Tone = 'done' | 'todo' | 'busy' | 'waiting' | 'problem' | 'later'

/** The installs shown, one per game: the one chosen by hand, else the one Cab Deck is set up in, else the first
 * found. */
export function gamesShown(setup: SetupState, chosen: Partial<Record<GameKind, GameInfo>>): GameInfo[] {
  return GAME_KINDS.flatMap((kind) => {
    const pick =
      chosen[kind] ?? setup.games.find((game) => game.kind === kind) ?? setup.found.find((game) => game.kind === kind)
    return pick ? [pick] : []
  })
}

/** What's known of a game's checks and installs, by its folder. */
export interface Known {
  checks: Record<string, GameCheck>
  /** A check that failed (`gameGone`, `notTheGame`…): the game can't be used. */
  checkErrors: Record<string, string>
  /** The last install into each, this run. */
  reports: Record<string, InstallReport>
  /** The folders of the games Cab Deck was updated since it put its plugin and mod in (`SetupState.outdated`): the
   * plugin may be current there and the screen mod not. */
  outdated?: string[]
}

export type PluginState = 'checking' | 'missing' | 'different' | 'current' | 'unusable'

/**
 * The screen and plugin in one game: an install that went in whole this run counts at once (the check after it
 * may lag). 'different' is any of: an older plugin, a plugin in but its screen mod failed to build, or Cab Deck
 * updated since both went in (`outdated`: the plugin may read current then).
 */
export function pluginOf(game: GameInfo, known: Known): PluginState {
  if (known.checkErrors[game.dir]) return 'unusable'
  const report = known.reports[game.dir]
  if (report?.plugin.state === 'installed') return report.modError ? 'different' : 'current'
  const plugin = known.checks[game.dir]?.plugin
  if (plugin === 'current' && known.outdated?.includes(game.dir)) return 'different'
  return plugin ?? 'checking'
}

/** Why the screen mod can't be built for this game (its version or mod set), once checked; it can't be installed
 * into until that's put right. */
export function modProblemOf(game: GameInfo, known: Known): string | null {
  return known.checks[game.dir]?.modProblem ?? null
}

/** The Game row: none found, being checked, one that can't be used, or every one fine. */
export function gameTone(games: GameInfo[], known: Known): Tone {
  if (!games.length) return 'todo'
  if (games.some((game) => known.checkErrors[game.dir])) return 'problem'
  if (games.some((game) => !known.checks[game.dir])) return 'busy'
  return 'done'
}

export type PluginAction = 'install' | 'update' | 'administrator'

export interface PluginStep {
  tone: Tone
  /** The one button, if there's something to do. */
  action: PluginAction | null
  /** The games it goes into, in order. */
  into: GameInfo[]
  /** What the last install that didn't go in said (Windows' permission, the game in use, a failure). */
  outcome: Exclude<PluginOutcome, { state: 'installed' }> | null
  /** The report of that install (one that didn't go in whole). */
  report: InstallReport | null
  /** Its screen mod's error, if the plugin went in but the screen couldn't be built. */
  modError: string | null
  /** The games whose screen mod can't be built (check's `modProblem`): they're left out of `into`. */
  problems: { game: GameInfo; text: string }[]
  /** The install can't start: the game is running (or not known yet whether it is). */
  blocked: boolean
}

export function pluginStep(
  games: GameInfo[],
  known: Known,
  { installing, running }: { installing: boolean; running: boolean | null },
): PluginStep {
  const usable = games.filter((game) => !known.checkErrors[game.dir])
  const states = usable.map((game) => pluginOf(game, known))
  const problems = usable.flatMap((game) => {
    const text = modProblemOf(game, known)
    return text ? [{ game, text }] : []
  })
  const into = usable.filter(
    (game, at) => (states[at] === 'missing' || states[at] === 'different') && !modProblemOf(game, known),
  )
  const report = into.map((game) => known.reports[game.dir]).find((each) => each && !each.done)
  const modError = report?.modError ?? null
  const outcome = report && report.plugin.state !== 'installed' ? report.plugin : null
  const action: PluginAction | null = !into.length
    ? null
    : outcome?.state === 'needsAdministrator' || outcome?.state === 'declined'
      ? 'administrator'
      : into.every((game) => pluginOf(game, known) === 'different')
        ? 'update'
        : 'install'
  const blocked = running !== false
  const tone: Tone = !usable.length
    ? 'later'
    : installing || states.includes('checking')
      ? 'busy'
      : problems.length
        ? 'problem'
        : !into.length
          ? 'done'
          : outcome?.state === 'failed' || modError
            ? 'problem'
            : running
              ? 'waiting'
              : 'todo'
  return {
    tone,
    action: tone === 'busy' ? null : action,
    into,
    outcome,
    report: report ?? null,
    modError,
    problems,
    blocked,
  }
}

/** The screen and plugin are in at least one game (then `finish_setup`, for the older code paths). */
export function pluginInSomewhere(games: GameInfo[], known: Known): boolean {
  return games.some((game) => pluginOf(game, known) === 'current')
}

export type MapView =
  | { kind: 'later' }
  | { kind: 'starting' }
  | { kind: 'building'; stage: MapStage }
  | { kind: 'waitingForGame'; stopped: boolean }
  | { kind: 'waitingForMemory'; needed: number; free: number }
  | { kind: 'ready'; othersBuilding: boolean }
  | { kind: 'failed'; error: string }
  | { kind: 'notAllowed' }

/** The Map row, from the host's status of the played profile's map (another profile's being made, once that's
 * ready, is said beside it). `pluginIn`: before it, there's no map to make yet. */
export function mapStep(status: HostStatus | null, pluginIn: boolean): { tone: Tone; view: MapView } {
  const map = status?.map
  if (!map || map.state === 'noGame') {
    return pluginIn ? { tone: 'busy', view: { kind: 'starting' } } : { tone: 'later', view: { kind: 'later' } }
  }
  switch (map.state) {
    case 'building':
      return { tone: 'busy', view: { kind: 'building', stage: map.stage } }
    case 'waitingForGame':
      return { tone: 'waiting', view: { kind: 'waitingForGame', stopped: map.stopped === true } }
    case 'waitingForMemory':
      return { tone: 'waiting', view: { kind: 'waitingForMemory', needed: map.needed, free: map.free } }
    case 'ready':
      return {
        tone: 'done',
        view: {
          kind: 'ready',
          othersBuilding: (status?.profileMaps ?? []).some((each) => each.status.state === 'building'),
        },
      }
    case 'failed':
      return { tone: 'problem', view: { kind: 'failed', error: map.error } }
    case 'notAllowed':
      return { tone: 'problem', view: { kind: 'notAllowed' } }
    default:
      // `unknown`, `queued`: on its way.
      return { tone: 'busy', view: { kind: 'starting' } }
  }
}

/** The maps that failed, to build again (`prepare_maps_again`'s folders); none known: every map. */
export function failedFolders(status: HostStatus | null): string[] | undefined {
  const folders = (status?.profileMaps ?? [])
    .filter((each) => each.status.state === 'failed')
    .map((each) => each.folder)
  return folders.length ? folders : undefined
}

export type PhoneView =
  | { kind: 'starting' }
  | { kind: 'failed'; error: string }
  | { kind: 'noNetwork' }
  | {
      kind: 'ready'
      url: string
      pairLink: string
      code: string
      clients: number
      firewall: Firewall
      /** The second place to open it, away from home (`null`: Tailscale isn't running on this PC). */
      tailscale: TailscaleView | null
      secure: SecureView
    }

/** "Away, over Tailscale": the address on the PC's Tailscale network, with its own pairing link and firewall state. */
export interface TailscaleView {
  url: string
  pairLink: string
  firewall: TailscaleFirewall
}

/** "Make it an app": the https address, with its own pairing link (the phone pairs again there: another origin), and
 * the link to the certificate the phone installs (over http, which works before the phone trusts anything). */
export interface SecureView {
  /** The https address, once the host serves it. */
  url: string | null
  pairLink: string | null
  certificateLink: string
  error: string | null
}

/** The Phone row, from the host's phone server. */
export function phoneStep(phone: PhoneStatus | null | undefined): { tone: Tone; view: PhoneView } {
  if (!phone) return { tone: 'busy', view: { kind: 'starting' } }
  if (phone.error) return { tone: 'problem', view: { kind: 'failed', error: phone.error } }
  if (!phone.url) return { tone: 'problem', view: { kind: 'noNetwork' } }
  return {
    tone: 'done',
    view: {
      kind: 'ready',
      url: phone.url,
      pairLink: pairingLink(phone.url, phone.code),
      code: phone.code,
      clients: phone.clients,
      firewall: phone.firewall,
      tailscale: phone.tailscaleUrl
        ? {
            url: phone.tailscaleUrl,
            pairLink: pairingLink(phone.tailscaleUrl, phone.code),
            firewall: phone.tailscaleFirewall ?? 'unknown',
          }
        : null,
      secure: secureView({ ...phone, url: phone.url }),
    },
  }
}

/** The certificate's path on the server (`phone_tls::CA_PATH`). */
export const CERTIFICATE_PATH = '/cab-deck.crt'

/** The "Make it an app" step's links, from the host's phone status. */
export function secureView(phone: PhoneStatus & { url: string }): SecureView {
  return {
    url: phone.secureUrl,
    pairLink: phone.secureUrl ? pairingLink(phone.secureUrl, phone.code) : null,
    certificateLink: `${phone.url.replace(/\/+$/, '')}${CERTIFICATE_PATH}`,
    error: phone.secureError,
  }
}

/**
 * What the QR code holds: the link with the code in its fragment (`http://192.168.0.113:8765/#pair=482913`). A
 * browser never sends the fragment to the server, and the phone's page removes it at once. Not six digits (the
 * server didn't make a code): the plain link.
 */
export function pairingLink(url: string, code: string): string {
  return /^\d{6}$/.test(code) ? `${url.replace(/\/+$/, '')}/#pair=${code}` : url
}

/** The firewall note the Phone step shows, if any: the three ways Windows can keep a phone out. Nothing once a
 * phone is connected, or when the firewall is open or not known. */
export function firewallNote(firewall: Firewall, clients: number): 'noRule' | 'blocked' | 'publicNetwork' | null {
  if (clients > 0) return null
  return firewall === 'noRule' || firewall === 'blocked' || firewall === 'publicNetwork' ? firewall : null
}

/** The firewall note for the Tailscale address, if any: no rule for it. Nothing once a phone is connected, or when
 * it's open or not known. */
export function tailscaleNote(firewall: TailscaleFirewall, clients: number): 'tailscaleNoRule' | null {
  return clients === 0 && firewall === 'noRule' ? 'tailscaleNoRule' : null
}

/** The code as it's read out: two groups of three (`482 913`); another length whole. */
export function codeGroups(code: string): string[] {
  const digits = code.replace(/\s+/g, '')
  return digits.length === 6 ? [digits.slice(0, 3), digits.slice(3)] : digits ? [digits] : []
}

/** The Phone row takes the window once the steps before it are all green: it's what the player uses each time. */
export function phoneFirst(tones: Tone[]): boolean {
  return tones.every((tone) => tone === 'done')
}

/** Bytes as the memory note says them (`3.5 GB`). */
export function gigabytes(bytes: number): string {
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(bytes / 1e9)} GB`
}
