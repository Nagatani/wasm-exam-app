import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parsePracticeResume } from './practiceResume.ts';

describe('parsePracticeResume', () => {
  it('reads a stored entry', () => {
    const v = { examId: 'e', examTitle: 'E', taskId: 't', taskTitle: 'T', openedAt: '2026-12-18T00:00:00.000Z' };
    assert.deepEqual(parsePracticeResume(JSON.stringify(v)), v);
  });

  it('ignores missing, corrupt or incomplete entries', () => {
    assert.equal(parsePracticeResume(null), null);
    assert.equal(parsePracticeResume('{'), null);
    assert.equal(parsePracticeResume(JSON.stringify({ examId: 'e' })), null);
  });
});
