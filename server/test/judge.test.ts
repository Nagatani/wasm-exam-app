import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import {
  judgeSubmission,
  type ClientTestCaseOutcome,
  type Comparison,
} from '../src/lib/judge.ts';
import { OUTPUT_LIMIT_BYTES } from '../../judge/runner/shared/output.js';

const EXACT: Comparison = { mode: 'EXACT', floatTolerance: 1e-6 };

// Three test cases: one sample, two hidden. Every expected output is "ok".
const TEST_CASES = [
  { id: 't1', expectedOutput: 'ok', isSample: true },
  { id: 't2', expectedOutput: 'ok', isSample: false },
  { id: 't3', expectedOutput: 'ok', isSample: false },
];

function outcome(
  testCaseId: string,
  stdout = 'ok',
  stage: ClientTestCaseOutcome['stage'] = 'success',
): ClientTestCaseOutcome {
  return { testCaseId, stage, stdout };
}

function judge(outcomes: ClientTestCaseOutcome[], opts: { partial?: boolean; points?: number; cmp?: Comparison } = {}) {
  return judgeSubmission(
    TEST_CASES,
    opts.points ?? 10,
    { compileFailed: false, outcomes },
    opts.cmp ?? EXACT,
    opts.partial ?? false,
  );
}

describe('judgeSubmission: overall status', () => {
  it('all passing → AC with full points', () => {
    const v = judge([outcome('t1'), outcome('t2'), outcome('t3')]);
    expect(v.overallStatus).toBe('AC');
    expect(v.score).toBe(10);
    expect(v.results.map((r) => r.status)).toEqual(['AC', 'AC', 'AC']);
  });

  it('compile failure → CE, no results, 0 points even with partial credit', () => {
    const v = judgeSubmission(TEST_CASES, 10, { compileFailed: true, outcomes: [] }, EXACT, true);
    expect(v).toEqual({ overallStatus: 'CE', results: [], score: 0 });
  });

  it('a missing outcome counts as WA with empty output', () => {
    const v = judge([outcome('t1'), outcome('t2')]);
    expect(v.overallStatus).toBe('WA');
    expect(v.results[2]).toMatchObject({ testCaseId: 't3', status: 'WA', actualOutput: '' });
  });

  it('maps runtime stages to per-test statuses and keeps partial stdout', () => {
    const v = judge([
      outcome('t1', 'partial', 'runtime_error'),
      outcome('t2', '', 'tle'),
      outcome('t3', '', 'mle'),
    ]);
    expect(v.results.map((r) => r.status)).toEqual(['RE', 'TLE', 'MLE']);
    expect(v.results[0].actualOutput).toBe('partial');
  });

  it('RE rolls into overall WA (RE is not a SubmissionStatus)', () => {
    const v = judge([outcome('t1'), outcome('t2', '', 'runtime_error'), outcome('t3')]);
    expect(v.overallStatus).toBe('WA');
  });

  it('overall TLE only when every failing test is TLE', () => {
    expect(judge([outcome('t1'), outcome('t2', '', 'tle'), outcome('t3', '', 'tle')]).overallStatus).toBe('TLE');
    expect(judge([outcome('t1'), outcome('t2', '', 'tle'), outcome('t3', 'ng')]).overallStatus).toBe('WA');
  });

  it('overall MLE only when every failing test is MLE', () => {
    expect(judge([outcome('t1'), outcome('t2', '', 'mle'), outcome('t3')]).overallStatus).toBe('MLE');
    expect(judge([outcome('t1'), outcome('t2', '', 'mle'), outcome('t3', '', 'tle')]).overallStatus).toBe('WA');
  });

  it('ignores outcomes for unknown test case ids', () => {
    const v = judge([outcome('t1'), outcome('t2'), outcome('t3'), outcome('bogus', 'x')]);
    expect(v.overallStatus).toBe('AC');
    expect(v.results).toHaveLength(3);
  });

  it('uses the task comparison mode', () => {
    // A trailing space inside the output: WA under EXACT (which only trims
    // the ends), AC under TRIM_TRAILING_WS — so the mode must reach the
    // comparison for the second verdict to differ.
    const cases = [{ id: 'm', expectedOutput: 'a\nb', isSample: false }];
    const run = { compileFailed: false, outcomes: [outcome('m', 'a \nb')] };
    expect(judgeSubmission(cases, 1, run, EXACT).overallStatus).toBe('WA');
    expect(judgeSubmission(cases, 1, run, { mode: 'TRIM_TRAILING_WS', floatTolerance: 1e-6 }).overallStatus).toBe('AC');
  });

  it('carries isSample through to results', () => {
    const v = judge([outcome('t1'), outcome('t2'), outcome('t3')]);
    expect(v.results.map((r) => r.isSample)).toEqual([true, false, false]);
  });
});

describe('judgeSubmission: expected files', () => {
  const testCases = [{ id: 't', expectedOutput: 'ok', isSample: false, expectedFiles: [{ name: 'a', content: '1\n2\n' }, { name: 'b', content: '' }] }];
  const run = (files: { name: string; content: string | null }[] | undefined, stdout = 'ok', cmp = EXACT) =>
    judgeSubmission(testCases, 10, { compileFailed: false, outcomes: [{ testCaseId: 't', stage: 'success', stdout, files }] }, cmp);

  it('the output and every file must match, by the comparison of the task', () => {
    expect(run([{ name: 'a', content: '1\r\n2' }, { name: 'b', content: '\n' }])).toMatchObject({ overallStatus: 'AC', score: 10 });
    expect(run([{ name: 'a', content: '1\n3' }, { name: 'b', content: '' }]).results[0]).toMatchObject({
      status: 'WA', hint: 'ファイル「a」の内容が違います。', files: [{ name: 'a', content: '1\n3', ok: false }, { ok: true }],
    });
    expect(run([{ name: 'a', content: '1.0000000001 2' }, { name: 'b', content: '' }], 'ok', { mode: 'FLOAT', floatTolerance: 1e-6 }).overallStatus).toBe('AC');
    expect(run([{ name: 'a', content: '1\n2' }, { name: 'b', content: '' }], 'no').results[0]!.status).toBe('WA');
  });

  it('a missing file is never right, even where an empty one is expected', () => {
    expect(run([{ name: 'a', content: '1\n2' }, { name: 'b', content: null }]).results[0]!.hint).toBe('ファイル「b」が作られていません。');
    expect(run(undefined).results[0]!.hint).toBe('ファイル「a」が作られていません。');
    expect(run([{ name: 'a', content: 'x'.repeat(OUTPUT_LIMIT_BYTES + 1) }, { name: 'b', content: '' }]).results[0]!.hint).toContain('大きすぎ');
  });
});

describe('judgeSubmission: output limit', () => {
  it('an output past the shared limit is RE, never compared', () => {
    const long = 'ok' + ' '.repeat(OUTPUT_LIMIT_BYTES); // would match "ok" after trimming
    const v = judge([outcome('t1', long), outcome('t2'), outcome('t3')]);
    expect(v.results[0]).toMatchObject({ status: 'RE', actualOutput: '' });
    expect(v.overallStatus).toBe('WA');
  });
});

describe('judgeSubmission: scoring', () => {
  it('all-or-nothing by default: 2/3 passing → 0', () => {
    const v = judge([outcome('t1'), outcome('t2'), outcome('t3', 'ng')]);
    expect(v.overallStatus).toBe('WA');
    expect(v.score).toBe(0);
  });

  it('partial credit: proportional and rounded (2/3 of 10 → 7)', () => {
    const v = judge([outcome('t1'), outcome('t2'), outcome('t3', 'ng')], { partial: true });
    expect(v.overallStatus).toBe('WA');
    expect(v.score).toBe(7);
  });

  it('partial credit: 1/3 of 10 → 3, 0/3 → 0, 3/3 → full', () => {
    expect(judge([outcome('t1'), outcome('t2', 'ng'), outcome('t3', 'ng')], { partial: true }).score).toBe(3);
    expect(judge([outcome('t1', 'ng'), outcome('t2', 'ng'), outcome('t3', 'ng')], { partial: true }).score).toBe(0);
    expect(judge([outcome('t1'), outcome('t2'), outcome('t3')], { partial: true }).score).toBe(10);
  });

  it('partial credit counts TLE/RE tests as not passed', () => {
    const v = judge([outcome('t1'), outcome('t2', '', 'tle'), outcome('t3', '', 'tle')], { partial: true, points: 9 });
    expect(v.overallStatus).toBe('TLE');
    expect(v.score).toBe(3);
  });

  it('zero test cases is never AC, so all-or-nothing scores 0 too', () => {
    const v = judgeSubmission([], 10, { compileFailed: false, outcomes: [] }, EXACT, false);
    expect(v).toMatchObject({ overallStatus: 'WA', score: 0 });
  });

  it('partial credit with zero test cases → 0', () => {
    const v = judgeSubmission([], 10, { compileFailed: false, outcomes: [] }, EXACT, true);
    expect(v.score).toBe(0);
  });
});

describe('judgeSubmission: non-revealing WA hints', () => {
  function hintFor(expected: string, actual: string, cmp: Comparison = EXACT) {
    const v = judgeSubmission(
      [{ id: 'h', expectedOutput: expected, isSample: false }],
      1,
      { compileFailed: false, outcomes: [outcome('h', actual)] },
      cmp,
    );
    return v.results[0];
  }

  it('trailing whitespace difference', () => {
    expect(hintFor('a\nb', 'a \nb').hint).toBe('行末の空白や改行の違いの可能性があります。');
  });

  it('blank line difference (checked before the line-count fallback)', () => {
    expect(hintFor('a\nb', 'a\n\nb').hint).toBe('空行の有無や位置の違いの可能性があります。');
  });

  it('case difference', () => {
    expect(hintFor('YES', 'yes').hint).toBe('大文字・小文字の違いの可能性があります。');
  });

  it('line count difference as the last resort', () => {
    expect(hintFor('1\n2', '1 2').hint).toBe('出力の行数が期待と異なります。');
  });

  it('no hint for a genuinely wrong answer with the same shape', () => {
    const r = hintFor('42', '41');
    expect(r.status).toBe('WA');
    expect(r.hint).toBeUndefined();
  });

  it('a trailing newline (as print() writes) is not a line count difference', () => {
    expect(hintFor('42', '41\n').hint).toBeUndefined();
    expect(hintFor('3', '-1\r\n').hint).toBeUndefined();
    expect(hintFor('1\n2', '1 2\n').hint).toBe('出力の行数が期待と異なります。');
  });

  it('no hint on AC', () => {
    expect(hintFor('ok', 'ok').hint).toBeUndefined();
  });

  it('no hint on RE/TLE/MLE or a missing outcome', () => {
    // t1 RE, t2 TLE, t3 MLE; a fourth case with no outcome at all.
    const v = judgeSubmission(
      [...TEST_CASES, { id: 't4', expectedOutput: 'ok', isSample: false }],
      10,
      {
        compileFailed: false,
        outcomes: [outcome('t1', 'OK', 'runtime_error'), outcome('t2', 'OK', 'tle'), outcome('t3', 'OK', 'mle')],
      },
      EXACT,
    );
    expect(v.results.map((r) => r.status)).toEqual(['RE', 'TLE', 'MLE', 'WA']);
    expect(v.results.map((r) => r.hint)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('skips the mode the task already uses and tries the next looser one', () => {
    // Under TRIM_TRAILING_WS this still fails (inner blank line); the hint
    // must come from IGNORE_BLANK_LINES, not re-report the trailing-ws one.
    const r = hintFor('a\nb', 'a  \n\nb', { mode: 'TRIM_TRAILING_WS', floatTolerance: 1e-6 });
    expect(r.hint).toBe('空行の有無や位置の違いの可能性があります。');
  });

  it('never includes the expected output in the hint', () => {
    const secret = 'SECRET_EXPECTED_VALUE';
    const r = hintFor(secret, secret.toLowerCase());
    expect(r.hint).toBeDefined();
    expect(r.hint).not.toContain(secret);
    expect(r.hint).not.toContain(secret.toLowerCase());
  });
});

describe('judgeSubmission: run time', () => {
  it('copies each outcome’s timeMs onto its result, and never lets it affect the verdict', () => {
    const v = judge([
      { ...outcome('t1'), timeMs: 12 },
      { ...outcome('t2', 'ng'), timeMs: 9999 },
      { ...outcome('t3', '', 'tle'), timeMs: 10000 },
    ]);
    expect(v.results.map((r) => [r.status, r.timeMs])).toEqual([
      ['AC', 12],
      ['WA', 9999],
      ['TLE', 10000],
    ]);
  });

  it('omits timeMs when the outcome has none (older clients / judge images)', () => {
    const v = judge([outcome('t1'), outcome('t2'), outcome('t3')]);
    expect(v.results.every((r) => !('timeMs' in r))).toBe(true);
    expect(v.overallStatus).toBe('AC');
  });
});
