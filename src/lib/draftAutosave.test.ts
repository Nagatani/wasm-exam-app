import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTOSAVE_IDLE_MS,
  AUTOSAVE_MAX_WAIT_MS,
  autosaveStatus,
  nextAutosaveDelay,
} from './draftAutosave.ts';

describe('nextAutosaveDelay', () => {
  it('saves the idle time after the last edit', () => {
    assert.equal(nextAutosaveDelay(1_000, 1_000, 1_000), AUTOSAVE_IDLE_MS);
    assert.equal(nextAutosaveDelay(2_000, 1_000, 1_000), AUTOSAVE_IDLE_MS - 1_000);
  });

  it('caps the wait while the student keeps typing', () => {
    const dirtySince = 0;
    // An edit every second: the idle timer alone would never fire.
    const lastEdit = AUTOSAVE_MAX_WAIT_MS - 1_000;
    assert.equal(nextAutosaveDelay(lastEdit, lastEdit, dirtySince), 1_000);
    assert.equal(nextAutosaveDelay(AUTOSAVE_MAX_WAIT_MS + 500, AUTOSAVE_MAX_WAIT_MS + 500, dirtySince), 0);
  });

  it('takes custom timings', () => {
    assert.equal(nextAutosaveDelay(0, 0, 0, 100, 50), 50);
  });
});

describe('autosaveStatus', () => {
  it('shows a save in flight first, then saved / pending / error', () => {
    assert.equal(autosaveStatus({ dirty: true, saving: true, failed: true }), 'saving');
    assert.equal(autosaveStatus({ dirty: false, saving: false, failed: false }), 'saved');
    assert.equal(autosaveStatus({ dirty: true, saving: false, failed: false }), 'pending');
    assert.equal(autosaveStatus({ dirty: true, saving: false, failed: true }), 'error');
  });

  it('drops an old failure once nothing is unsaved', () => {
    assert.equal(autosaveStatus({ dirty: false, saving: false, failed: true }), 'saved');
  });
});
