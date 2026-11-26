import { IN_APP, call } from '../bridge'

/**
 * Every call the slim window makes to the app, in one place: a command renamed on the Rust side is one edit
 * here. The ones it shares with the old onboarding are re-exported from where they already live.
 */
export {
  checkGame,
  installIntoGame,
  chooseGameFolder,
  finishSetup,
  gameRunning,
  prepareMapsAgain,
  setupState,
  uninstallFromGame,
} from '../setup'
export { appLogPlace, type PhoneStatus } from '../useHostStatus'

/** Asks Windows (one permission prompt) to let phones on the home network reach Cab Deck. `false`: the player said
 * no to the prompt. */
export function allowPhonesFirewall(): Promise<boolean> {
  return call<boolean>('allow_phones_firewall')
}

/** In the preview only (`?slim=installing|admin|failed|inuse`): the install starts by itself, so the state it
 * ends in shows without a click. Always `false` in the app. */
export const PREVIEW_AUTO_INSTALL: boolean =
  !IN_APP &&
  ['installing', 'admin', 'failed', 'inuse', 'modError'].includes(
    new URLSearchParams(location.search).get('slim') ?? '',
  )
