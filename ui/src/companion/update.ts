import { useEffect, useState } from 'react'
import { call, on } from './bridge'

/** An update to Cab Deck, found on its releases. Mirrors the app's `update::Offer`. */
export interface Offer {
  version: string
  /** What's new: the changelog's notes for it (Markdown, a list). */
  notes: string
  /** When it was released, `YYYY-MM-DD`. */
  date: string | null
}

/** How far the download is. */
export interface Progress {
  done: number
  total: number | null
}

/** The update found, if one is: as the app had it when asked, then looked for at once (the companion opening:
 * whichever page it opens on, an update is offered), then as the app finds one (every few hours). */
export function useUpdateOffer(): Offer | null {
  const [offer, setOffer] = useState<Offer | null>(null)
  useEffect(() => {
    let live = true
    const take = (found: Offer | null) => live && found && setOffer(found)
    call<Offer | null>('update_offer').then(take, () => {})
    lookForUpdate().then(
      (looked) => take(looked.offer),
      () => {},
    )
    const stop = on<Offer>('update-found', setOffer)
    return () => {
      live = false
      stop()
    }
  }, [])
  return offer
}

/** What looking for an update came to. Mirrors the app's `update::Looked`. */
export interface Looked {
  /** Whether there's a release feed to look at: without one, finding nothing means nothing was looked at. */
  feed: boolean
  offer: Offer | null
}

/** Looks for an update now. */
export function lookForUpdate(): Promise<Looked> {
  return call('look_for_update')
}

/** Opens Cab Deck's releases page in the browser (the app knows the address). */
export function openReleases(): Promise<void> {
  return call('open_releases')
}

/** What the About page's update row says: an update found, up to date (only when a feed was looked at and had
 * nothing), a link to look by hand (no feed: never "up to date" for what wasn't checked), or nothing yet. */
export type UpdateRow = 'available' | 'upToDate' | 'check' | 'looking'

export function updateRow(offer: Offer | null, looked: Looked | null): UpdateRow {
  if (offer) return 'available'
  if (!looked) return 'looking'
  return looked.feed ? 'upToDate' : 'check'
}

/** Installs the update found: comes back only if it couldn't (Cab Deck quits for the installer). */
export function installUpdate(): Promise<void> {
  return call('install_update')
}

/** Follows the download of the update being installed. */
export function onUpdateProgress(handler: (progress: Progress) => void): () => void {
  return on<Progress>('update-progress', handler)
}

/** The notes' lines: the changelog's list items, without their Markdown, each whole (the changelog wraps an
 * item onto indented lines after its first). */
export function noteLines(notes: string): string[] {
  const items: string[] = []
  let inItem = false
  for (const raw of notes.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('- ') || line.startsWith('* ')) {
      items.push(line.slice(2))
      inItem = true
    } else if (inItem && line && /^\s/.test(raw)) {
      items[items.length - 1] += ` ${line}`
    } else {
      inItem = false
    }
  }
  return items.map((item) => item.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`(.+?)`/g, '$1'))
}
