/**
 * The storage keys Haulnav (Cab Deck's earlier name) kept, and the names they have now. A page copies what it finds
 * under an old name to the new one before anything reads storage (`runStorageMigration.ts`), so a player's
 * settings, sign-in marks, recent places and a paired phone's token carry over the rename. Each page's origin is
 * unchanged (the pages' virtual hosts keep their names: the origin owns what is stored), so the old keys are
 * there to be found.
 *
 * The key `haulnav.launchCopy.v<N>.…` copies are not here: they are rebuilt on use, and `launchCopies.ts` removes the
 * old ones.
 */
export const RENAMED: Record<string, string> = {
  'haulnav.cabin': 'cabdeck.cabin',
  'haulnav.cabin.demo': 'cabdeck.cabin.demo',
  'haulnav.recents': 'cabdeck.recents',
  'haulnav.placeFilter': 'cabdeck.placeFilter',
  'haulnav.map.view': 'cabdeck.map.view',
  'haulnav.safari': 'cabdeck.safari',
  'haulnav.youtube': 'cabdeck.youtube',
  'haulnav.youtubeMusic': 'cabdeck.youtubeMusic',
  'haulnav.youtubeMusic.volume': 'cabdeck.youtubeMusic.volume',
  'haulnav.spotify.kept': 'cabdeck.spotify.kept',
  'haulnav.spotify.volume': 'cabdeck.spotify.volume',
  'haulnav-guidance-voice': 'cabdeck-guidance-voice',
  'haulnav.companion.signedIn': 'cabdeck.companion.signedIn',
  'haulnav.phone.token': 'cabdeck.phone.token',
  'haulnav.phone.blackNight': 'cabdeck.phone.blackNight',
  'haulnav.phone.keepScreenOn': 'cabdeck.phone.keepScreenOn',
  'haulnav.phone.sheetOpen': 'cabdeck.phone.sheetOpen',
  'haulnav.phone.voice': 'cabdeck.phone.voice',
  'haulnav.phone.overBeep': 'cabdeck.phone.overBeep',
  'haulnav.phone.mapLook': 'cabdeck.phone.mapLook',
  'haulnav.phone.mapColours': 'cabdeck.phone.mapColours',
}

/**
 * Copies each value kept under an old key of `map` to its new key, unless the new key has one already (what was
 * written under the new name wins, as it is newer), and takes the old key out. Returns how many keys were moved.
 * Storage that is blocked or full (private windows, a page with storage off) moves nothing and says nothing: the
 * page runs as a first visit would.
 */
export function migrateStorage(storage: Storage, map: Record<string, string> = RENAMED): number {
  let moved = 0
  for (const [oldKey, newKey] of Object.entries(map)) {
    try {
      const value = storage.getItem(oldKey)
      if (value === null) continue
      if (storage.getItem(newKey) === null) storage.setItem(newKey, value)
      storage.removeItem(oldKey)
      moved += 1
    } catch {
      // This key stays where it is; the next key may still move.
    }
  }
  return moved
}
