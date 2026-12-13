import { describe, expect, it } from 'vitest';
import { compareOutput } from '../../shared/judging.js';
import { compareOutput as serverCompare } from '../src/lib/judge';
import { compareOutput as clientCompare } from '../../src/lib/compareOutput';
import { COMPARE_CASES } from './fixtures/compareOutputCases';

const DEFAULT_TOLERANCE = 1e-6;

// One implementation (shared/judging.js) used by the server's judgeSubmission()
// and the teacher's verification panels.
describe('compareOutput (shared/judging.js)', () => {
  it.each(COMPARE_CASES)('$name', (c) => {
    const floatTolerance = c.floatTolerance ?? DEFAULT_TOLERANCE;
    expect(compareOutput(c.expected, c.actual, { mode: c.mode, floatTolerance })).toBe(c.match);
  });

  it('is the very function both sides import', () => {
    expect(serverCompare).toBe(compareOutput);
    expect(clientCompare).toBe(compareOutput);
  });
});
