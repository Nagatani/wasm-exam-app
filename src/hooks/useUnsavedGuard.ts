import { useEffect } from 'react';
import { confirmDiscard, guardBack } from '../lib/leaveGuard';

/**
 * While `dirty` is true, ask before the unsaved changes are lost: the
 * browser's own prompt on a full page unload (refresh, tab close, external
 * navigation), the app's dialog on the browser's back / forward. In-app
 * links aren't intercepted: they ask through GuardedLink / `beforeNavigate`.
 *
 * `back: false` for a page that keeps the edits itself when left (the exam
 * task page's local copy).
 */
export function useUnsavedGuard(dirty: boolean, { back = true }: { back?: boolean } = {}): void {
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    const releaseBack = back ? guardBack() : undefined;
    return () => {
      window.removeEventListener('beforeunload', handler);
      releaseBack?.();
    };
  }, [dirty, back]);
}

/**
 * `beforeNavigate` handler for TopBar / UserDrawer / GuardedLink on a page
 * guarded by useUnsavedGuard: ask before leaving unsaved edits behind.
 */
export function confirmLeaveIfDirty(dirty: boolean): () => Promise<boolean> {
  return async () => !dirty || confirmDiscard();
}
