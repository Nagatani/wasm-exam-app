import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearPlaygrounds, parsePlayground, playgroundGeneration, readPlayground, writePlayground } from './playground.ts';

function memoryStore(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
    map,
  };
}

test('parsePlayground keeps only what the page wrote', () => {
  assert.equal(parsePlayground(null), null);
  assert.equal(parsePlayground('not json'), null);
  assert.equal(parsePlayground(JSON.stringify({ language: 'COBOL', codes: {} })), null);
  assert.deepEqual(parsePlayground(JSON.stringify({ language: 'JS', codes: { JS: 'x', PYTHON: 1, JAVA: 'y', COBOL: 'z' } })), {
    language: 'JS',
    codes: { JS: 'x', JAVA: 'y' },
    input: '',
  });
});

test('write, read per account, and clear every account', () => {
  const store = memoryStore({ other: 'keep' });
  writePlayground('u1', { language: 'PYTHON', codes: { PYTHON: 'print(1)' }, input: '3' }, store);
  writePlayground('u2', { language: 'C', codes: {}, input: '' }, store);
  assert.deepEqual(readPlayground('u1', store), { language: 'PYTHON', codes: { PYTHON: 'print(1)' }, input: '3' });
  assert.equal(readPlayground('u3', store), null);
  clearPlaygrounds(store);
  assert.deepEqual([...store.map.keys()], ['other']);
});

test('clearing moves the generation on, so a write scheduled before it can be dropped', () => {
  const before = playgroundGeneration();
  clearPlaygrounds(memoryStore({}));
  assert.notEqual(playgroundGeneration(), before);
});
