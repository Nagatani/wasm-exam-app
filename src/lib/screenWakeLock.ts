// Keeps the screen from dimming / sleeping while the app is in use (Screen
// Wake Lock API). When the display sleeps, the computer may sleep too: WebGPU
// then loses its device (a WebLLM model is gone) and the browser may discard
// the tab, so a student coming back to the seat found the page reloaded.
//
// Holders are counted: the lock is held while at least one holder is active
// and the page is visible. The browser releases it whenever the page is
// hidden (another tab, a minimized window), so it is requested again when the
// page becomes visible. Browsers without the API (or a refused request, e.g.
// on low battery) simply don't get it: nothing else depends on it.
//
// `createScreenWakeLock` takes the browser pieces it uses so the counting can
// be unit-tested; the app uses the shared `screenWakeLock` instance.

export interface WakeLockEnv {
  // navigator.wakeLock.request('screen'), or null when unsupported.
  request: (() => Promise<WakeLockSentinelLike>) | null;
  isVisible: () => boolean;
  onVisibilityChange: (handler: () => void) => void;
}

export interface WakeLockSentinelLike {
  readonly released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: 'release', handler: () => void) => void;
}

export interface ScreenWakeLock {
  // Starts holding the screen awake; call the returned function to stop
  // (calling it more than once is harmless).
  hold: () => () => void;
  isHeld: () => boolean;
  subscribe: (listener: () => void) => () => void;
}

export function createScreenWakeLock(env: WakeLockEnv): ScreenWakeLock {
  let holders = 0;
  let sentinel: WakeLockSentinelLike | null = null;
  let requesting = false;
  let listening = false;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };
  const isHeld = () => sentinel !== null && !sentinel.released;

  const releaseLock = () => {
    const current = sentinel;
    sentinel = null;
    if (current && !current.released) void current.release().catch(() => {});
    notify();
  };

  const acquire = async () => {
    if (!env.request || holders === 0 || requesting || isHeld() || !env.isVisible()) return;
    requesting = true;
    try {
      const next = await env.request();
      if (holders === 0) {
        void next.release().catch(() => {});
        return;
      }
      sentinel = next;
      next.addEventListener('release', () => {
        if (sentinel === next) sentinel = null;
        notify();
      });
      notify();
    } catch {
      // Refused (hidden page, battery saver, permissions policy): try again
      // on the next visibility change.
    } finally {
      requesting = false;
    }
    // A holder may have left while the request was pending.
    if (holders === 0 && sentinel) releaseLock();
  };

  return {
    hold() {
      if (!listening) {
        listening = true;
        env.onVisibilityChange(() => {
          if (env.isVisible()) void acquire();
        });
      }
      holders += 1;
      void acquire();
      let done = false;
      return () => {
        if (done) return;
        done = true;
        holders -= 1;
        if (holders === 0) releaseLock();
      };
    },
    isHeld,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function browserEnv(): WakeLockEnv {
  const hasApi = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  return {
    request: hasApi ? () => navigator.wakeLock.request('screen') : null,
    isVisible: () => typeof document !== 'undefined' && document.visibilityState === 'visible',
    onVisibilityChange: (handler) => {
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', handler);
    },
  };
}

export const screenWakeLock: ScreenWakeLock = createScreenWakeLock(browserEnv());
