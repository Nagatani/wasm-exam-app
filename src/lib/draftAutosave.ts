// When the exam task page saves the draft by itself (useDraftAutosave). Pure,
// so the timing rules are unit-tested without React or timers.

/** Save once the student has stopped typing for this long. */
export const AUTOSAVE_IDLE_MS = 3_000;
/** …but never let edits wait longer than this while they keep typing. */
export const AUTOSAVE_MAX_WAIT_MS = 30_000;
/** After a failed save, try again this long after the failure. */
export const AUTOSAVE_RETRY_MS = 10_000;

/**
 * Milliseconds from `now` until the next automatic save of unsaved edits:
 * `idleMs` after the last edit, capped at `maxWaitMs` after the edits first
 * became unsaved (`dirtySince`). Never negative.
 */
export function nextAutosaveDelay(
  now: number,
  lastEditAt: number,
  dirtySince: number,
  idleMs: number = AUTOSAVE_IDLE_MS,
  maxWaitMs: number = AUTOSAVE_MAX_WAIT_MS,
): number {
  const at = Math.min(lastEditAt + idleMs, dirtySince + maxWaitMs);
  return Math.max(0, at - now);
}

export type AutosaveStatus = 'saved' | 'pending' | 'saving' | 'error';

/**
 * The status shown under the editor. A save in flight wins; unsaved edits
 * after a failed save are an `error` until a save succeeds, otherwise
 * `pending` (the timer will save them).
 */
export function autosaveStatus(state: { dirty: boolean; saving: boolean; failed: boolean }): AutosaveStatus {
  if (state.saving) return 'saving';
  if (!state.dirty) return 'saved';
  return state.failed ? 'error' : 'pending';
}
