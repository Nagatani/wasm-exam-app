import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

// A stand-in for py.worker.ts: records requests and lets each test answer
// them in any order (or never).
type Request = { op: string; id: number; source?: string; stdin?: string; files?: unknown; collect?: unknown };
class FakeWorker {
  static all: FakeWorker[] = [];
  requests: Request[] = [];
  terminated = false;
  private listeners: Record<string, Array<(e: unknown) => void>> = { message: [], error: [] };
  constructor() {
    FakeWorker.all.push(this);
  }
  addEventListener(type: string, fn: (e: unknown) => void) {
    this.listeners[type].push(fn);
  }
  removeEventListener(type: string, fn: (e: unknown) => void) {
    this.listeners[type] = this.listeners[type].filter((f) => f !== fn);
  }
  postMessage(msg: Request) {
    this.requests.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  reply(req: Request, data: Record<string, unknown>) {
    for (const fn of [...this.listeners.message]) fn({ data: { op: req.op, id: req.id, ...data } });
  }
  crash(message: string) {
    for (const fn of [...this.listeners.error]) fn({ message });
  }
}

const tick = () => new Promise((r) => setImmediate(r));

// A fresh module per test: pyRunner keeps its worker in module state.
let n = 0;
async function load() {
  return import(`./pyRunner.ts?case=${++n}`) as Promise<typeof import('./pyRunner.ts')>;
}

beforeEach(() => {
  FakeWorker.all = [];
  (globalThis as { Worker?: unknown }).Worker = FakeWorker;
});
afterEach(() => {
  mock.timers.reset();
  delete (globalThis as { Worker?: unknown }).Worker;
});

describe('pyRunner', () => {
  it('a run never takes the in-flight prewarm’s reply (request ids)', async () => {
    const produced = [{ name: 'b', content: null }];
    const py = await load();
    py.prewarmPyRunner(); // prepare #1 on the worker, still loading
    const run = py.runPyOnce('print(input())', { input: '7\n', files: [{ name: 'a', content: 'x' }], collect: ['b'] }); // not loaded yet → its own prepare, then run
    await tick();
    const w = FakeWorker.all[0];
    const [prewarm, ownPrepare] = w.requests;
    assert.deepEqual([prewarm.op, ownPrepare.op], ['prepare', 'prepare']);
    assert.notEqual(prewarm.id, ownPrepare.id);

    // Replies arrive out of order; each call takes only its own.
    w.reply(ownPrepare, { ok: true });
    await tick();
    const runReq = w.requests[2];
    assert.equal(runReq.op, 'run');
    w.reply(prewarm, { ok: true, stdout: '' }); // must not be taken as the run result
    w.reply(runReq, { ok: true, stdout: '7\n', files: null, produced, stderr: '' });
    const sent = w.requests.at(-1)!;
    assert.deepEqual([sent.files, sent.collect], [[{ name: 'a', content: 'x' }], ['b']]);
    assert.deepEqual(await run, { ok: true, stdout: '7\n', stderr: '', timedOut: false, oom: false, files: null, produced });
    assert.equal(py.pyRunnerState(), 'ready');
  });

  it('a loaded worker runs directly; MemoryError comes back as oom', async () => {
    const py = await load();
    const prep = py.preparePy('x = 1');
    await tick();
    const w = FakeWorker.all[0];
    w.reply(w.requests[0], { ok: true });
    assert.deepEqual(await prep, { ok: true, error: '' });

    const run = py.runPyOnce('x = [0] * 10**9', { input: '' });
    await tick();
    assert.equal(w.requests.length, 2); // no second prepare
    w.reply(w.requests[1], { ok: false, stdout: '', stderr: 'MemoryError', oom: true });
    assert.equal((await run).oom, true);
  });

  it('a run timeout replaces the worker, and the next run loads Pyodide again before running', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const py = await load();
    const prep = py.preparePy('pass');
    await tick();
    const w1 = FakeWorker.all[0];
    w1.reply(w1.requests[0], { ok: true });
    await prep;

    const looping = py.runPyOnce('while True: pass', { input: '' });
    await tick();
    mock.timers.tick(15_000);
    assert.deepEqual(await looping, { ok: false, stdout: '', stderr: '実行時間の上限を超えました。', timedOut: true });
    assert.equal(w1.terminated, true);

    const next = py.runPyOnce('print(1)', { input: '' });
    await tick();
    const w2 = FakeWorker.all[1];
    assert.ok(w2 && w2 !== w1);
    assert.equal(w2.requests[0].op, 'prepare'); // the download isn't charged to the run limit
    w2.reply(w2.requests[0], { ok: true });
    await tick();
    w2.reply(w2.requests[1], { ok: true, stdout: '1\n', stderr: '' });
    assert.equal((await next).stdout, '1\n');
  });

  it('a stale timer from a replaced worker doesn’t kill the current one', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const py = await load();
    py.prewarmPyRunner(); // prepare on w1 with the 90s load timer, never answered
    const prep = py.preparePy('pass'); // also on w1
    await tick();
    const w1 = FakeWorker.all[0];
    w1.reply(w1.requests[1], { ok: false, fatal: true }); // Pyodide failed to load → reset
    await assert.rejects(prep, /読み込みに失敗しました/);
    assert.equal(w1.terminated, true);

    const run = py.runPyOnce('print(2)', { input: '' });
    await tick();
    const w2 = FakeWorker.all[1];
    w2.reply(w2.requests[0], { ok: true });
    await tick();
    w2.reply(w2.requests[1], { ok: true, stdout: '2\n', stderr: '' });
    assert.equal((await run).stdout, '2\n');

    mock.timers.tick(90_000); // the prewarm's load timer on w1 fires now
    assert.equal(w2.terminated, false);
    const again = py.runPyOnce('print(3)', { input: '' });
    await tick();
    assert.equal(FakeWorker.all.length, 2); // still w2, still loaded: no new prepare
    assert.equal(w2.requests.at(-1)!.op, 'run');
    w2.reply(w2.requests.at(-1)!, { ok: true, stdout: '3\n', stderr: '' });
    assert.equal((await again).stdout, '3\n');
  });

  it('a worker crash is reported as a load failure and the next call gets a fresh worker', async () => {
    const py = await load();
    const prep = py.preparePy('pass');
    await tick();
    FakeWorker.all[0].crash('boom');
    await assert.rejects(prep, /Pyodide）の読み込みに失敗しました/);
    assert.equal(FakeWorker.all[0].terminated, true);

    const retry = py.preparePy('pass');
    await tick();
    assert.equal(FakeWorker.all.length, 2);
    // Answered, or its 90 s load timer would keep the test process alive.
    const w2 = FakeWorker.all[1];
    w2.reply(w2.requests[0], { ok: true });
    assert.equal((await retry).ok, true);
  });

  it('a load failure before a run rejects; a crash during one is the program’s runtime error', async () => {
    const py = await load();
    const unloaded = py.runPyOnce('print(1)', { input: '' });
    await tick();
    const w1 = FakeWorker.all[0];
    w1.reply(w1.requests[0], { ok: false, fatal: true });
    await assert.rejects(unloaded, /読み込みに失敗しました/);

    const run = py.runPyOnce('open(0).read()', { input: '' });
    await tick();
    const w2 = FakeWorker.all[1];
    w2.reply(w2.requests[0], { ok: true });
    await tick();
    w2.reply(w2.requests[1], { ok: false, fatal: true });
    const result = await run;
    assert.equal(result.ok, false);
    assert.match(result.stderr, /異常終了/);
  });

  it('stopping a run replaces a loaded worker, but never one still loading Pyodide', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const py = await load();
    const prep = py.preparePy('pass');
    await tick();
    const w1 = FakeWorker.all[0];
    py.stopPyRun();
    assert.equal(w1.terminated, false);
    w1.reply(w1.requests[0], { ok: true });
    await prep;

    void py.runPyOnce('while True: pass', { input: '' });
    await tick();
    py.stopPyRun();
    assert.equal(w1.terminated, true);
    // The next worker is already loading for the next run.
    assert.equal(FakeWorker.all.length, 2);
    assert.equal(FakeWorker.all[1].requests[0].op, 'prepare');
  });
});
