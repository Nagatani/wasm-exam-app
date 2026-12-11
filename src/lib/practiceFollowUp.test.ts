import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isStruggling, STRUGGLE_MIN_SUBMISSIONS, strugglingTaskIds } from './practiceFollowUp.ts';

describe('practice follow-up (つまずき)', () => {
  it('is 3+ submissions on a task without any AC', () => {
    assert.equal(STRUGGLE_MIN_SUBMISSIONS, 3);
    assert.equal(isStruggling({ taskId: 'a', submissionCount: 3, solved: false }), true);
    assert.equal(isStruggling({ taskId: 'a', submissionCount: 2, solved: false }), false);
    assert.equal(isStruggling({ taskId: 'a', submissionCount: 9, solved: true }), false);
    assert.equal(isStruggling({ taskId: 'a', submissionCount: 0, solved: false }), false);
  });

  it('lists the struggling tasks of a student, in order', () => {
    assert.deepEqual(
      strugglingTaskIds([
        { taskId: 't1', submissionCount: 5, solved: false },
        { taskId: 't2', submissionCount: 5, solved: true },
        { taskId: 't3', submissionCount: 3, solved: false },
      ]),
      ['t1', 't3'],
    );
  });
});
