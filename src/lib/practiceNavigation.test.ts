import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { nextTaskInOrder, nextUnsolvedTask } from './practiceNavigation.ts';

type Progress = 'solved' | 'attempted' | 'none';
const task = (id: string, order: number, progress: Progress = 'none') => ({ id, order, progress });

describe('nextTaskInOrder', () => {
  it('follows the order field, not the array order', () => {
    const tasks = [task('c', 2), task('a', 0), task('b', 1)];
    assert.equal(nextTaskInOrder(tasks, 'a')?.id, 'b');
    assert.equal(nextTaskInOrder(tasks, 'b')?.id, 'c');
  });

  it('is null on the last task and for an unknown id', () => {
    const tasks = [task('a', 0), task('b', 1)];
    assert.equal(nextTaskInOrder(tasks, 'b'), null);
    assert.equal(nextTaskInOrder(tasks, 'x'), null);
  });

  it('skips nothing: a solved next task is still next', () => {
    assert.equal(nextTaskInOrder([task('a', 0), task('b', 1, 'solved')], 'a')?.id, 'b');
  });
});

describe('nextUnsolvedTask', () => {
  it('skips solved tasks after the current one', () => {
    const tasks = [task('a', 0), task('b', 1, 'solved'), task('c', 2, 'attempted')];
    assert.equal(nextUnsolvedTask(tasks, 'a')?.id, 'c');
  });

  it('wraps around to an unsolved task before the current one', () => {
    const tasks = [task('a', 0), task('b', 1, 'solved'), task('c', 2, 'solved')];
    assert.equal(nextUnsolvedTask(tasks, 'c')?.id, 'a');
  });

  it('is null once every other task is solved, whatever the current one is', () => {
    const tasks = [task('a', 0, 'solved'), task('b', 1), task('c', 2, 'solved')];
    assert.equal(nextUnsolvedTask(tasks, 'b'), null);
    assert.equal(nextUnsolvedTask([task('a', 0)], 'a'), null);
  });
});
