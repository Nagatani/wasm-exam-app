import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import { compareOutput } from '../../shared/judging.js';
import { compareOutput as serverCompare } from '../src/lib/judge.ts';
import { compareOutput as clientCompare } from '../../src/lib/compareOutput.ts';
import { COMPARE_CASES } from './fixtures/compareOutputCases.ts';

const DEFAULT_TOLERANCE = 1e-6;

// One implementation (shared/judging.js) used by the server's judgeSubmission()
// and the teacher's verification panels.
describe('compareOutput (shared/judging.js)', () => {
  for (const c of COMPARE_CASES) {
    it(c.name, () => {
      const floatTolerance = c.floatTolerance ?? DEFAULT_TOLERANCE;
      expect(compareOutput(c.expected, c.actual, { mode: c.mode, floatTolerance })).toBe(c.match);
    });
  }

  it('is the very function both sides import', () => {
    expect(serverCompare).toBe(compareOutput);
    expect(clientCompare).toBe(compareOutput);
  });
});
