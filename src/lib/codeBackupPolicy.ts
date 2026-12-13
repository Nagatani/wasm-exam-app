// The decisions behind useCodeBackup (src/hooks/useCodeBackup.ts), kept pure
// so they can be unit-tested without React or localStorage.
import type { LocalBackup } from './localBackup.ts';

/**
 * What to do with the backup stored for a key when the page has loaded
 * `loadedCode`: a copy that differs is offered back (`pending`); an identical
 * one is redundant and removed.
 */
export function checkStoredBackup(
  stored: LocalBackup | null,
  loadedCode: string,
): { pending: LocalBackup | null; clearStored: boolean } {
  if (!stored) return { pending: null, clearStored: false };
  if (stored.code === loadedCode) return { pending: null, clearStored: true };
  return { pending: stored, clearStored: false };
}

export type BackupAction = 'none' | 'write' | 'clear' | 'keep';

/**
 * What the write effect does for the current state:
 * - not ready (the key's stored backup hasn't been checked yet) → nothing.
 *   Clearing here would delete the backup about to be offered.
 * - dirty → write the code (debounced), even while a backup is pending: the
 *   banner still offers the old copy from memory, and losing what was typed
 *   in a crash is worse.
 * - clean, nothing pending → clear (the server has this code).
 * - clean, a backup pending → keep it until the banner is answered.
 */
export function backupAction(state: { ready: boolean; dirty: boolean; pending: LocalBackup | null }): BackupAction {
  if (!state.ready) return 'none';
  if (state.dirty) return 'write';
  return state.pending ? 'keep' : 'clear';
}

/**
 * The debounced write to flush when `leavingKey` is left (key change or
 * unmount), if it belongs to that key.
 */
export function writeToFlush(
  pendingWrite: { key: string; code: string } | null,
  leavingKey: string,
): { key: string; code: string } | null {
  return pendingWrite && pendingWrite.key === leavingKey ? pendingWrite : null;
}
