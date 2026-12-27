import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { runtimeStore } from '../../scripts/lib/runtimeStore.mjs';
import { expect } from './expect.ts';

// The self-hosted runtimes on disk (scripts/fetch-runtimes.mjs): what the daily
// check calls complete, and that a failed download never takes away a copy.

const DIR = 'editor/1.0/min/vs';
let root = '';
const file = (name: string) => path.join(root, DIR, name);
const fill = (text: string) => (staging: string) => {
  fs.mkdirSync(path.join(staging, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(staging, 'loader.js'), text);
  fs.writeFileSync(path.join(staging, 'sub', 'a.css'), 'a');
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-store-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('runtimeStore', () => {
  it('knows a complete copy from a missing, changed or partial one', async () => {
    const store = runtimeStore(root);
    expect(await store.inspect(DIR)).toEqual({ state: 'missing', files: 0, bytes: 0 });
    await store.install(DIR, fill('one'));
    expect(await store.inspect(DIR)).toEqual({ state: 'ok', files: 2, bytes: 4 });

    fs.writeFileSync(file('loader.js'), 'two');
    expect((await store.inspect(DIR)).state).toBe('damaged');
    await store.install(DIR, fill('one'));
    expect((await store.inspect(DIR)).state).toBe('ok');
    fs.rmSync(file('sub/a.css'));
    expect((await store.inspect(DIR)).state).toBe('damaged');
  });

  it('distrusts a copy without a record of its checksums', async () => {
    fill('one')(path.join(root, DIR));
    expect((await runtimeStore(root).inspect(DIR)).state).toBe('damaged');
  });

  it('checks a single file against its pinned checksum', async () => {
    const store = runtimeStore(root);
    const sums = { '': 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' };
    await store.install('clang/x.webc', (staging) => fs.writeFileSync(staging, 'abc'));
    expect(await store.inspect('clang/x.webc', sums)).toEqual({ state: 'ok', files: 1, bytes: 3 });
    fs.writeFileSync(path.join(root, 'clang/x.webc'), 'abd');
    expect((await store.inspect('clang/x.webc', sums)).state).toBe('damaged');
  });

  it('keeps the old copy when a download fails, and leaves nothing behind', async () => {
    const store = runtimeStore(root);
    await store.install(DIR, fill('one'));
    await expect(
      store.install(DIR, (staging) => {
        fill('half')(staging);
        throw new Error('offline');
      }),
    ).rejects.toThrow('offline');
    expect(fs.readFileSync(file('loader.js'), 'utf8')).toBe('one');
    expect(fs.readdirSync(path.dirname(path.join(root, DIR)))).toEqual(['vs']);
  });
});
