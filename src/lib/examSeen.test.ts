import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { correctedTasks, readClosedNotices, readSeenStatements, writeClosedNotices, writeSeenStatement } from './examSeen.ts';

const store = new Map<string, string>();

describe('examSeen', () => {
  beforeEach(() => {
    store.clear();
    Object.assign(globalThis, {
      sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
    });
  });

  it('points out only tasks already opened whose statement changed', () => {
    assert.deepEqual(correctedTasks({ a: '1', b: '1', gone: '1' }, { a: '1', b: '2', c: '1' }), ['b']);
  });

  it('keeps each attempt apart', () => {
    writeSeenStatement('x', 'a', '1');
    writeSeenStatement('x', 'b', '2');
    writeSeenStatement('y', 'a', '9');
    assert.deepEqual(readSeenStatements('x'), { a: '1', b: '2' });
    writeClosedNotices('x', ['n']);
    assert.deepEqual(readClosedNotices('x'), ['n']);
    assert.deepEqual(readClosedNotices('y'), []);
  });

  it('survives a broken entry', () => {
    store.set('wasm-exam-seen-tasks:x', '{');
    store.set('wasm-exam-seen-notices:x', '{}');
    assert.deepEqual(readSeenStatements('x'), {});
    assert.deepEqual(readClosedNotices('x'), []);
  });
});
