import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { backupAction, checkStoredBackup, writeToFlush } from './codeBackupPolicy.ts';

const backup = (code: string) => ({ code, savedAt: 1 });

describe('checkStoredBackup', () => {
  it('nothing stored → nothing to offer or clear', () => {
    assert.deepEqual(checkStoredBackup(null, 'x'), { pending: null, clearStored: false });
  });

  it('a copy equal to the loaded code is dropped, not offered', () => {
    assert.deepEqual(checkStoredBackup(backup('same'), 'same'), { pending: null, clearStored: true });
  });

  it('a differing copy is offered and left in storage', () => {
    const stored = backup('typed before the crash');
    assert.deepEqual(checkStoredBackup(stored, 'server draft'), { pending: stored, clearStored: false });
  });
});

describe('backupAction', () => {
  it('does nothing before the key has been checked (would delete the backup about to be offered)', () => {
    for (const dirty of [false, true]) {
      assert.equal(backupAction({ ready: false, dirty, pending: null }), 'none');
      assert.equal(backupAction({ ready: false, dirty, pending: backup('old') }), 'none');
    }
  });

  it('clean with nothing pending → clear', () => {
    assert.equal(backupAction({ ready: true, dirty: false, pending: null }), 'clear');
  });

  it('clean with a backup pending → keep it until the banner is answered', () => {
    assert.equal(backupAction({ ready: true, dirty: false, pending: backup('old') }), 'keep');
  });

  it('dirty → write, also while a backup is pending', () => {
    assert.equal(backupAction({ ready: true, dirty: true, pending: null }), 'write');
    assert.equal(backupAction({ ready: true, dirty: true, pending: backup('old') }), 'write');
  });
});

describe('writeToFlush', () => {
  it('flushes only the leaving key’s unwritten edit', () => {
    const w = { key: 'practice:u:t1', code: 'x' };
    assert.equal(writeToFlush(w, 'practice:u:t1'), w);
    assert.equal(writeToFlush(w, 'practice:u:t2'), null);
    assert.equal(writeToFlush(null, 'practice:u:t1'), null);
  });
});
