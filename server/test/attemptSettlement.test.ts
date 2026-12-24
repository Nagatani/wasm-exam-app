import { afterEach, describe, it, mock } from 'node:test';
import { expect, fn } from './expect.ts';
import { fakeSql } from './fakeSql.ts';

// maybeSettleAttempt's two branches are covered end to end by the
// integration suite (examFlow.test.ts, "auto-finalize at the deadline");
// what's left here is the batch settler's concurrency and failure handling,
// which needs a controllable beginGrading.
const mockAttemptFindMany = fn();
const mockOtherQuery = fn();
const mockBeginGrading = fn();

// Module mocks must be in place before attempts.ts is imported (below).
mock.module(import.meta.resolve('../src/lib/db.ts'), {
  namedExports: {
    sql: fakeSql((query, values) =>
      query.startsWith('SELECT id, "studentId", "startedAt" FROM exam_attempts')
        ? mockAttemptFindMany(query, values)
        : mockOtherQuery(query, values),
    ),
  },
});

mock.module(import.meta.resolve('../src/lib/grading.ts'), {
  namedExports: {
    beginGrading: (...args: unknown[]) => mockBeginGrading(...args),
  },
});

const { settleExpiredAttemptsForExam } = await import('../src/lib/attempts.ts');

describe('settleExpiredAttemptsForExam', () => {
  afterEach(() => {
    for (const m of [mockAttemptFindMany, mockOtherQuery, mockBeginGrading]) m.mockClear();
  });

  it('settles only expired attempts using preloaded extensions and respects bounded concurrency', async () => {
    const now = new Date('2026-10-01T12:00:00.000Z').getTime();
    const exam = { id: 'exam-1', timeLimitMinutes: 60, closesAt: null };
    mockAttemptFindMany.mockResolvedValueOnce([
      // Expired (started 90m ago, no extension)
      { id: 'exp-1', studentId: 's1', startedAt: new Date(now - 90 * 60_000) },
      // Extended by 45m -> deadline is +15m from now (NOT expired)
      { id: 'ext-1', studentId: 's2', startedAt: new Date(now - 90 * 60_000) },
      // Expired (started 70m ago)
      { id: 'exp-2', studentId: 's3', startedAt: new Date(now - 70 * 60_000) },
      // Expired (started 65m ago)
      { id: 'exp-3', studentId: 's4', startedAt: new Date(now - 65 * 60_000) },
      // Not expired (started 10m ago)
      { id: 'act-1', studentId: 's5', startedAt: new Date(now - 10 * 60_000) },
    ]);

    let inFlight = 0;
    let peakInFlight = 0;
    mockBeginGrading.mockImplementation(async (id: string) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight -= 1;
      if (id === 'exp-2') throw new Error('transient');
      return true;
    });

    const accommodations = new Map([['s2', { extraMinutes: 45, extraAttempts: 0, lateClosesAt: null }]]);
    const settledCount = await settleExpiredAttemptsForExam(exam, accommodations, 2, now);

    // exp-1 and exp-3 succeeded; exp-2 failed transiently and was skipped; ext-1 & act-1 untouched.
    expect(settledCount).toBe(2);
    expect(mockBeginGrading).toHaveBeenCalledTimes(3);
    expect(mockBeginGrading.mock.calls.map((c) => c[0]).sort()).toEqual(['exp-1', 'exp-2', 'exp-3']);
    expect(peakInFlight).toBeLessThanOrEqual(2);
    // One query for the attempts; no per-attempt extension queries.
    expect(mockAttemptFindMany).toHaveBeenCalledTimes(1);
    expect(mockOtherQuery).not.toHaveBeenCalled();
  });
});
