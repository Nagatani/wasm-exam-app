import { useEffect, useSyncExternalStore } from 'react';
import { screenWakeLock } from '../lib/screenWakeLock';

// Keeps the screen awake while `active` and the component is mounted (see
// src/lib/screenWakeLock.ts). Returns whether the lock is currently held —
// by this or any other holder.
export function useScreenWakeLock(active = true): boolean {
  useEffect(() => {
    if (!active) return;
    return screenWakeLock.hold();
  }, [active]);
  return useSyncExternalStore(screenWakeLock.subscribe, screenWakeLock.isHeld, () => false);
}
