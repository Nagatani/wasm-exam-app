import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createScreenWakeLock, type WakeLockSentinelLike } from './screenWakeLock.ts';

function fakeEnv(options: { supported?: boolean; refuse?: boolean } = {}) {
  let visible = true;
  let visibilityHandler: (() => void) | null = null;
  const sentinels: Array<WakeLockSentinelLike & { fireRelease: () => void }> = [];
  let requests = 0;
  const env = {
    request:
      options.supported === false
        ? null
        : async () => {
            requests += 1;
            if (options.refuse) throw new Error('NotAllowedError');
            const handlers: Array<() => void> = [];
            const s = {
              released: false,
              async release() {
                if (s.released) return;
                s.released = true;
                handlers.forEach((h) => h());
              },
              addEventListener(_type: 'release', h: () => void) {
                handlers.push(h);
              },
              // What the browser does when the page is hidden.
              fireRelease() {
                s.released = true;
                handlers.forEach((h) => h());
              },
            };
            sentinels.push(s);
            return s;
          },
    isVisible: () => visible,
    onVisibilityChange: (h: () => void) => {
      visibilityHandler = h;
    },
  };
  return {
    env,
    sentinels,
    requests: () => requests,
    setVisible(v: boolean) {
      visible = v;
      if (!v) sentinels.filter((s) => !s.released).forEach((s) => s.fireRelease());
      visibilityHandler?.();
    },
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('screenWakeLock', () => {
  it('holds the lock while any holder is active, and releases it after the last', async () => {
    const f = fakeEnv();
    const lock = createScreenWakeLock(f.env);
    const a = lock.hold();
    const b = lock.hold();
    await tick();
    assert.equal(lock.isHeld(), true);
    assert.equal(f.requests(), 1);
    a();
    a(); // a second call is harmless
    assert.equal(lock.isHeld(), true);
    b();
    assert.equal(lock.isHeld(), false);
    assert.equal(f.sentinels[0].released, true);
  });

  it('requests the lock again when the page becomes visible after being hidden', async () => {
    const f = fakeEnv();
    const lock = createScreenWakeLock(f.env);
    const release = lock.hold();
    await tick();
    f.setVisible(false);
    assert.equal(lock.isHeld(), false);
    f.setVisible(true);
    await tick();
    assert.equal(lock.isHeld(), true);
    assert.equal(f.requests(), 2);
    release();
    f.setVisible(false);
    f.setVisible(true);
    await tick();
    assert.equal(f.requests(), 2); // no holder, no request
  });

  it('releases a lock granted after its only holder left', async () => {
    const f = fakeEnv();
    const lock = createScreenWakeLock(f.env);
    const release = lock.hold();
    release();
    await tick();
    assert.equal(lock.isHeld(), false);
    assert.ok(f.sentinels.every((s) => s.released));
  });

  it('does nothing without the API, and survives a refused request', async () => {
    const none = createScreenWakeLock(fakeEnv({ supported: false }).env);
    none.hold()();
    assert.equal(none.isHeld(), false);
    const f = fakeEnv({ refuse: true });
    const refused = createScreenWakeLock(f.env);
    refused.hold();
    await tick();
    assert.equal(refused.isHeld(), false);
  });

  it('notifies subscribers when the lock changes', async () => {
    const f = fakeEnv();
    const lock = createScreenWakeLock(f.env);
    let calls = 0;
    lock.subscribe(() => (calls += 1));
    const release = lock.hold();
    await tick();
    release();
    assert.ok(calls >= 2);
  });
});
