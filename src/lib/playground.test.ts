import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addFile, clearPlaygrounds, parsePlayground, playgroundGeneration, readPlayground, writePlayground } from './playground.ts';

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
    files: [],
  });
  const file = { name: 'a.csv', content: '1' };
  const stored = { language: 'JAVA', codes: {}, input: '', files: [file, { name: 'b' }, null, ...Array(9).fill(file)] };
  assert.deepEqual(parsePlayground(JSON.stringify(stored))?.files, Array(5).fill(file));
});

test('addFile adds a file, or replaces the one of that name', () => {
  const files = addFile(addFile([], 'a.csv', '1\r\n2\r\n'), 'b.txt', 'x');
  assert.deepEqual(files, [{ name: 'a.csv', content: '1\n2\n' }, { name: 'b.txt', content: 'x' }]);
  assert.deepEqual(addFile(files, 'A.csv', '3'), [{ name: 'A.csv', content: '3' }, { name: 'b.txt', content: 'x' }]);
});

test('write, read per account, and clear every account', () => {
  const store = memoryStore({ other: 'keep' });
  writePlayground('u1', { language: 'PYTHON', codes: { PYTHON: 'print(1)' }, input: '3', files: [] }, store);
  writePlayground('u2', { language: 'C', codes: {}, input: '', files: [] }, store);
  assert.deepEqual(readPlayground('u1', store), { language: 'PYTHON', codes: { PYTHON: 'print(1)' }, input: '3', files: [] });
  assert.equal(readPlayground('u3', store), null);
  clearPlaygrounds(store);
  assert.deepEqual([...store.map.keys()], ['other']);
});

test('clearing moves the generation on, so a write scheduled before it can be dropped', () => {
  const before = playgroundGeneration();
  clearPlaygrounds(memoryStore({}));
  assert.notEqual(playgroundGeneration(), before);
});
