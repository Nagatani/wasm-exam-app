import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatRate,
  matchedPatterns,
  summarizeDrafts,
  summarizeExplanations,
  summarizeHints,
  summarizeTokens,
  type DraftRunRecord,
} from './evalScoring.ts';

const draft = (extra: Partial<DraftRunRecord>): DraftRunRecord => ({
  caseId: 'c',
  sample: 1,
  ms: 2000,
  acceptable: true,
  firstAcceptable: true,
  candidates: [{ n: 1, acceptable: true }],
  warnings: [],
  verifiedCount: 5,
  ...extra,
});

describe('evaluation scoring', () => {
  it('matchedPatterns lists the sources that match', () => {
    assert.deepEqual(matchedPatterns('n + 1 までにする', [/n\s*\+\s*1/, /逆/]), ['n\\s*\\+\\s*1']);
  });

  it('summarizeDrafts counts first and final acceptance, repairs and candidates', () => {
    const s = summarizeDrafts([
      draft({}),
      draft({
        firstAcceptable: false,
        ms: 6000,
        candidates: [
          { n: 1, repairedFrom: 'runtime', repairKept: false, acceptable: false },
          { n: 2, repairedFrom: 'compile', repairKept: true, acceptable: true },
        ],
      }),
      draft({ acceptable: false, firstAcceptable: false, error: '失敗', candidates: [{ n: 1, error: '失敗' }] }),
    ]);
    assert.deepEqual(s, {
      runs: 3,
      acceptable: 2,
      firstAcceptable: 1,
      errors: 1,
      repairsTried: 2,
      repairsKept: 1,
      meanCandidates: 1.5,
      meanSeconds: (2 + 6 + 2) / 3,
    });
  });

  it('summarizeHints is per stage, skipping stages not run', () => {
    const s = summarizeHints([
      { caseId: 'a', stage: 1, sample: 1, ms: 1000, text: 'x', flagged: [] },
      { caseId: 'a', stage: 2, sample: 1, ms: 3000, text: 'y', flagged: ['>='] },
      { caseId: 'a', stage: 2, sample: 2, ms: 1000, flagged: [], error: 'コード' },
    ]);
    assert.deepEqual(s, [
      { stage: 1, runs: 1, errors: 0, flagged: 0, meanSeconds: 1 },
      { stage: 2, runs: 2, errors: 1, flagged: 1, meanSeconds: 2 },
    ]);
  });

  it('summarizeExplanations and summarizeTokens', () => {
    assert.deepEqual(
      summarizeExplanations([
        { caseId: 'a', sample: 1, ms: 1000, text: 'x', namesCause: true },
        { caseId: 'b', sample: 1, ms: 3000, namesCause: false, error: 'e' },
      ]),
      { runs: 2, errors: 1, namesCause: 1, meanSeconds: 2 },
    );
    assert.deepEqual(
      summarizeTokens([
        { id: 'ja', estimated: 100, actual: 80 },
        { id: 'code', estimated: 100, actual: 120 },
      ]),
      { texts: 2, maxRatio: 1.2, underestimated: ['code'] },
    );
    assert.deepEqual(summarizeTokens([]), { texts: 0, maxRatio: null, underestimated: [] });
  });

  it('formatRate', () => {
    assert.equal(formatRate(2, 3), '2/3（67%）');
    assert.equal(formatRate(0, 0), '—');
  });
});
