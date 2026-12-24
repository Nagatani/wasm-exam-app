import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import { capOutput, storableText } from '../../judge/runner/shared/output.js';
import { judgeSubmission } from '../src/lib/judge.ts';

describe('storableText', () => {
  it('shows a NUL and half a surrogate pair, and leaves everything else', () => {
    expect(storableText('a\0b')).toBe('a␀b');
    expect(storableText('\ud83d|\ude00')).toBe('�|�');
    expect(storableText('日本語 😀\n')).toBe('日本語 😀\n');
    expect(capOutput('3\0')).toBe('3␀');
  });

  it('is what a submission is judged and recorded with', () => {
    const cases = [{ id: 'a', isSample: true, expectedOutput: '3' }];
    const judged = judgeSubmission(cases, 10, {
      compileFailed: false,
      outcomes: [{ testCaseId: 'a', stage: 'success', stdout: '3\0' }],
    });
    expect(judged.results[0]).toMatchObject({ status: 'WA', actualOutput: '3␀' });
  });
});
