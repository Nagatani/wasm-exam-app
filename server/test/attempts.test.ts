import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import { LANGUAGES, isServerExec } from '../src/lib/language.ts';
import { ALL_LANGUAGES, isServerExec as clientIsServerExec } from '../../src/lib/language.ts';
import { OUTPUT_LIMIT_BYTES, capOutput } from '../../judge/runner/shared/output.js';
import { attemptDeadline } from '../src/lib/attempts.ts';
import { judgeInputFromContainer } from '../src/lib/judgeInput.ts';

const START = new Date('2026-09-25T10:00:00.000Z');
const at = (iso: string) => new Date(iso);

describe('attemptDeadline', () => {
  it('startedAt + time limit when there is no closesAt', () => {
    expect(attemptDeadline(START, 60)).toEqual(at('2026-09-25T11:00:00.000Z'));
    expect(attemptDeadline(START, 60, null)).toEqual(at('2026-09-25T11:00:00.000Z'));
  });

  it('clamps to closesAt when it comes first', () => {
    expect(attemptDeadline(START, 60, at('2026-09-25T10:30:00.000Z'))).toEqual(
      at('2026-09-25T10:30:00.000Z'),
    );
  });

  it('uses the time limit when closesAt is later', () => {
    expect(attemptDeadline(START, 60, at('2026-09-25T12:00:00.000Z'))).toEqual(
      at('2026-09-25T11:00:00.000Z'),
    );
  });

  it('extraMinutes extends the time limit', () => {
    expect(attemptDeadline(START, 60, null, 15)).toEqual(at('2026-09-25T11:15:00.000Z'));
  });

  it('extraMinutes also extends the personal closesAt', () => {
    // limit: 10:00 + 75m = 11:15; closesAt 10:30 + 15m = 10:45 → earlier wins.
    expect(attemptDeadline(START, 60, at('2026-09-25T10:30:00.000Z'), 15)).toEqual(
      at('2026-09-25T10:45:00.000Z'),
    );
  });

  it('a start after closesAt yields a deadline already in the past', () => {
    const late = at('2026-09-25T13:00:00.000Z');
    expect(attemptDeadline(late, 60, at('2026-09-25T12:00:00.000Z')).getTime()).toBeLessThan(late.getTime());
  });
});

describe('language routing', () => {
  // The server and the frontend each decide which languages run on the judge
  // for a preview; they must agree (the frontend sends no outcomes for those).
  it('the server and the frontend agree: only Java previews on the judge', () => {
    const server = LANGUAGES.filter(isServerExec);
    expect(server).toEqual(['JAVA']);
    expect(ALL_LANGUAGES.filter(clientIsServerExec)).toEqual(server);
  });
});

describe('judgeInputFromContainer', () => {
  const base = { stderr: '', exitCode: 0, timedOut: false, oom: false };

  it('compile failure → compileFailed with no outcomes', () => {
    expect(
      judgeInputFromContainer({ compile: { ok: false, stderr: 'error' }, results: [] }),
    ).toEqual({ compileFailed: true, outcomes: [] });
  });

  it('maps timedOut / oom / non-zero exit / success to stages', () => {
    const input = judgeInputFromContainer({
      compile: { ok: true, stderr: '' },
      results: [
        { ...base, id: 'a', stdout: 'ok' },
        { ...base, id: 'b', stdout: '', timedOut: true, exitCode: 137 },
        { ...base, id: 'c', stdout: '', oom: true, exitCode: 1 },
        { ...base, id: 'd', stdout: 'partial', exitCode: 1 },
      ],
    });
    expect(input.compileFailed).toBe(false);
    expect(input.outcomes).toEqual([
      { testCaseId: 'a', stage: 'success', stdout: 'ok' },
      { testCaseId: 'b', stage: 'tle', stdout: '' },
      { testCaseId: 'c', stage: 'mle', stdout: '' },
      { testCaseId: 'd', stage: 'runtime_error', stdout: 'partial' },
    ]);
  });

  it('a clean exit whose output went past the shared limit is a runtime error', () => {
    const input = judgeInputFromContainer({
      compile: { ok: true, stderr: '' },
      results: [{ ...base, id: 'x', stdout: capOutput('y'.repeat(OUTPUT_LIMIT_BYTES * 2)) }],
    });
    expect(input.outcomes[0].stage).toBe('runtime_error');
  });

  it('timedOut wins over oom', () => {
    const input = judgeInputFromContainer({
      compile: { ok: true, stderr: '' },
      results: [{ ...base, id: 'x', stdout: '', timedOut: true, oom: true }],
    });
    expect(input.outcomes[0].stage).toBe('tle');
  });
});
