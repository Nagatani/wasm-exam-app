import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clearProgress,
  completedKeys,
  draftKey,
  explainKey,
  hintKey,
  loadProgress,
  parseSavedReport,
  PROGRESS_STORAGE_KEY,
  saveProgress,
  SLEEP_GAP_MS,
  SleepWatcher,
  SleptError,
  tokenKey,
  type EvalReport,
} from './evalProgress.ts';

const report = (extra: Partial<EvalReport> = {}): EvalReport => ({
  startedAt: '2026-12-17T00:00:00.000Z',
  userAgent: 'test',
  config: {
    assistPresetId: 'qwen3.5-4b',
    hintPresetId: 'qwen3.5-4b',
    samples: 3,
    suites: { drafts: true, hints: true, explanations: true, tokens: true },
    hintStages: [1, 2, 3],
  },
  models: { assist: 'a', hint: 'h' },
  drafts: [],
  hints: [],
  explanations: [],
  tokens: [],
  ...extra,
});

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

// A clock and an interval that the test moves by hand.
function fakeClock() {
  let now = 0;
  let tick: (() => void) | null = null;
  return {
    deps: {
      now: () => now,
      setInterval: (fn: () => void) => {
        tick = fn;
        return 1;
      },
      clearInterval: () => {
        tick = null;
      },
    },
    advance(ms: number) {
      now += ms;
    },
    beat() {
      tick?.();
    },
    get running() {
      return tick !== null;
    },
  };
}

describe('evaluation progress', () => {
  it('completedKeys lists every run the report holds', () => {
    const keys = completedKeys(
      report({
        drafts: [{ caseId: 'sum', sample: 2 } as EvalReport['drafts'][number]],
        hints: [{ caseId: 'max', stage: 3, sample: 1 } as EvalReport['hints'][number]],
        explanations: [{ caseId: 'zero', sample: 1 } as EvalReport['explanations'][number]],
        tokens: [{ id: 'numbers', model: 'a', estimated: 1, actual: 1 }],
      }),
    );
    assert.deepEqual(
      [...keys].sort(),
      [draftKey('sum', 2), explainKey('zero', 1), hintKey('max', 3, 1), tokenKey('a', 'numbers')].sort(),
    );
    assert.ok(!keys.has(hintKey('max', 2, 1)));
  });

  it('saves, loads and clears the report', () => {
    const storage = memoryStorage();
    assert.equal(loadProgress(storage), null);
    assert.equal(saveProgress(storage, report({ sleepRetries: 1 })), true);
    assert.equal(loadProgress(storage)?.sleepRetries, 1);
    clearProgress(storage);
    assert.equal(storage.map.has(PROGRESS_STORAGE_KEY), false);
  });

  it('reports a refused save instead of throwing', () => {
    const storage = {
      ...memoryStorage(),
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    assert.equal(saveProgress(storage, report()), false);
  });

  it('ignores saved text that is not a report', () => {
    assert.equal(parseSavedReport(null), null);
    assert.equal(parseSavedReport('{'), null);
    assert.equal(parseSavedReport('[]'), null);
    assert.equal(parseSavedReport(JSON.stringify({ ...report(), hints: undefined })), null);
    assert.equal(parseSavedReport(JSON.stringify({ ...report(), config: { samples: 3 } })), null);
    assert.equal(parseSavedReport(JSON.stringify(report()))?.startedAt, report().startedAt);
  });
});

describe('SleepWatcher', () => {
  it('passes a task through when the computer stays awake', async () => {
    const clock = fakeClock();
    const watcher = new SleepWatcher(clock.deps);
    const task = watcher.run(Promise.resolve(42));
    clock.advance(5000);
    clock.beat();
    assert.equal(await task, 42);
    await assert.rejects(watcher.run(Promise.reject(new Error('model error'))), /model error/);
  });

  it('gives up on a task that never settles as soon as a late beat shows a sleep', async () => {
    const clock = fakeClock();
    const watcher = new SleepWatcher(clock.deps);
    const task = watcher.run(new Promise(() => {}));
    clock.advance(SLEEP_GAP_MS + 1);
    clock.beat();
    await assert.rejects(task, SleptError);
  });

  it('turns a result or an error that spans a sleep into SleptError', async () => {
    const clock = fakeClock();
    const watcher = new SleepWatcher(clock.deps);
    let fail!: (err: Error) => void;
    const failing = watcher.run(new Promise((_, reject) => (fail = reject)));
    // The GPU error arrives right after waking, before the next beat.
    clock.advance(SLEEP_GAP_MS + 1);
    fail(new Error('device lost'));
    await assert.rejects(failing, SleptError);

    let finish!: (v: string) => void;
    const finishing = watcher.run(new Promise<string>((resolve) => (finish = resolve)));
    clock.advance(SLEEP_GAP_MS + 1);
    finish('a time limit that ran out while asleep');
    await assert.rejects(finishing, SleptError);
  });

  it('does not take hidden-tab timer throttling for a sleep', async () => {
    const clock = fakeClock();
    const watcher = new SleepWatcher(clock.deps);
    const task = watcher.run(new Promise((resolve) => setTimeout(() => resolve('ok'), 10)));
    clock.advance(60_000);
    clock.beat();
    assert.equal(await task, 'ok');
  });

  it('stop() ends the heartbeat', () => {
    const clock = fakeClock();
    const watcher = new SleepWatcher(clock.deps);
    assert.equal(clock.running, true);
    watcher.stop();
    assert.equal(clock.running, false);
  });
});
