// Moves the keys of the old name's storage to Cab Deck's names (storageMigration.ts), as this module is evaluated.
// Each page's `main.tsx` imports it FIRST and it imports nothing else: the stores read their storage when their
// modules are evaluated (zustand's persist), so the keys must have moved before any of those is.
import { migrateStorage } from './storageMigration'

try {
  migrateStorage(localStorage)
} catch {
  // No storage at all (blocked): nothing to move.
}
