import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AUTOSAVE_RETRY_MS,
  autosaveStatus,
  nextAutosaveDelay,
  type AutosaveStatus,
} from '../lib/draftAutosave';

interface DraftAutosaveOptions<S> {
  /** Changes on every edit; each change (re)schedules the save. */
  code: string;
  /** Whether there are edits not yet saved (drives the status). */
  dirty: boolean;
  /** False while loading or after time-up: nothing is scheduled. */
  enabled: boolean;
  /**
   * What to save, read when a save is started (so a save always sends one
   * consistent state: the task, its code and its metrics of that moment), or
   * null when nothing is unsaved.
   */
  snapshot: () => S | null;
  persist: (snapshot: S) => Promise<void>;
}

export interface DraftAutosave {
  status: AutosaveStatus;
  /** The last failure's message (meaningful while `status` is `error`). */
  errorMessage: string | null;
  /**
   * Saves now (cancelling the timer) and resolves once everything up to this
   * moment is saved: true, or false if the save failed. Saves run one at a
   * time, in order, so a navigation awaiting this never overtakes one.
   */
  saveNow: () => Promise<boolean>;
}

/**
 * The exam task page's automatic draft save: `AUTOSAVE_IDLE_MS` after the
 * student stops typing, at most `AUTOSAVE_MAX_WAIT_MS` after the edits began,
 * and again `AUTOSAVE_RETRY_MS` after a failure. Edits made while a save is
 * in flight are scheduled again once it finishes.
 */
export function useDraftAutosave<S>({
  code,
  dirty,
  enabled,
  snapshot,
  persist,
}: DraftAutosaveOptions<S>): DraftAutosave {
  // Latest callbacks, so the timers and the save chain never call a stale one.
  const snapshotRef = useRef(snapshot);
  const persistRef = useRef(persist);
  const enabledRef = useRef(enabled);
  useEffect(() => {
    snapshotRef.current = snapshot;
    persistRef.current = persist;
    enabledRef.current = enabled;
  });

  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEditAtRef = useRef(0);
  const dirtySinceRef = useRef<number | null>(null);
  const chainRef = useRef<Promise<boolean>>(Promise.resolve(true));
  // saveNow and schedule call each other; this breaks the cycle.
  const saveNowRef = useRef<() => Promise<boolean>>(() => Promise.resolve(true));

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const schedule = useCallback(
    (delay?: number) => {
      clearTimer();
      if (!enabledRef.current) return;
      const now = Date.now();
      dirtySinceRef.current ??= now;
      const wait = delay ?? nextAutosaveDelay(now, lastEditAtRef.current, dirtySinceRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void saveNowRef.current();
      }, wait);
    },
    [clearTimer],
  );

  const saveNow = useCallback((): Promise<boolean> => {
    clearTimer();
    const snap = snapshotRef.current();
    if (snap === null) {
      // Nothing unsaved now; still wait for a save in flight. How that (or an
      // earlier) one ended doesn't matter by itself: a failure whose code was
      // given up since (the other screen's draft taken, another task opened)
      // must not keep the student here.
      return chainRef.current.then(() => (snapshotRef.current() === null ? true : saveNowRef.current()));
    }
    const run = chainRef.current.then(async () => {
      setSaving(true);
      try {
        await persistRef.current(snap);
        setErrorMessage(null);
        return true;
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : '下書きの保存に失敗しました。');
        return false;
      } finally {
        setSaving(false);
      }
    });
    chainRef.current = run;
    void run.then((ok) => {
      if (chainRef.current !== run) return; // a later save takes over
      if (!ok) {
        schedule(AUTOSAVE_RETRY_MS);
      } else if (snapshotRef.current() !== null) {
        // Typed while this save was in flight.
        dirtySinceRef.current = Date.now();
        schedule();
      } else {
        dirtySinceRef.current = null;
      }
    });
    return run;
  }, [clearTimer, schedule]);
  useEffect(() => {
    saveNowRef.current = saveNow;
  }, [saveNow]);

  // Every edit pushes the idle timer back (capped by the max wait).
  useEffect(() => {
    if (!enabled) {
      clearTimer();
      return;
    }
    if (snapshotRef.current() === null) {
      // Back to the saved code (e.g. undo): nothing to save or retry.
      dirtySinceRef.current = null;
      clearTimer();
      return;
    }
    lastEditAtRef.current = Date.now();
    schedule();
  }, [code, enabled, clearTimer, schedule]);

  useEffect(() => clearTimer, [clearTimer]);

  return {
    status: autosaveStatus({ dirty, saving, failed: errorMessage !== null }),
    errorMessage,
    saveNow,
  };
}
