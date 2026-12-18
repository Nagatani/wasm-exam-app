import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterPractice, practiceState } from './practiceFilter.ts';

const set = (taskCount: number, solvedTaskCount: number, submissionCount: number) => ({
  taskCount,
  solvedTaskCount,
  submissionCount,
});

describe('practiceState', () => {
  it('is todo before any submission, doing after, done once every task is solved', () => {
    assert.equal(practiceState(set(3, 0, 0)), 'todo');
    assert.equal(practiceState(set(3, 1, 4)), 'doing');
    assert.equal(practiceState(set(3, 0, 1)), 'doing');
    assert.equal(practiceState(set(3, 3, 5)), 'done');
  });

  it('never calls an empty set done', () => {
    assert.equal(practiceState(set(0, 0, 0)), 'todo');
  });
});

describe('filterPractice', () => {
  it('keeps the matching sets in order', () => {
    const sets = [set(2, 2, 2), set(2, 0, 0), set(2, 1, 1)];
    assert.deepEqual(filterPractice(sets, 'all'), sets);
    assert.deepEqual(filterPractice(sets, 'done'), [sets[0]]);
    assert.deepEqual(filterPractice(sets, 'todo'), [sets[1]]);
    assert.deepEqual(filterPractice(sets, 'doing'), [sets[2]]);
  });
});
