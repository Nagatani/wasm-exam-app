import { describe, expect, it } from 'vitest';
import {
  JUDGE_COMPILE_TIMEOUT_MS,
  JUDGE_NODE_RUNNER_BASE_MS,
  JUDGE_SLOT_WAIT_MS,
  computeJudgeTimeoutMs,
  type JudgeRunRequest,
} from '../src/lib/judgeClient';

function makeTests(count: number, timeLimitMs = 2_000): JudgeRunRequest['tests'] {
  return Array.from({ length: count }, (_, i) => ({ id: `tc-${i}`, stdin: '', timeLimitMs, memoryLimitMb: 128 }));
}

// What the judge may spend before the tests: the run-slot wait plus compiling
// (Java / C) or the JS/TS/Python runner's start-up budget, plus 5s slack.
const COMPILED = JUDGE_SLOT_WAIT_MS + JUDGE_COMPILE_TIMEOUT_MS + 5_000; // 60s
const RUNNER = JUDGE_SLOT_WAIT_MS + JUDGE_NODE_RUNNER_BASE_MS + 5_000; // 130s

describe('computeJudgeTimeoutMs', () => {
  it('never gives up before the judge could: a 5-test Python TLE after a cold start', () => {
    // runner start-up + 5 × (15s + 2s)
    expect(computeJudgeTimeoutMs({ language: 'PYTHON', tests: makeTests(5) }, 60_000)).toBe(RUNNER + 85_000);
  });

  it('scales with the test count for C / JS / TS', () => {
    expect(computeJudgeTimeoutMs({ language: 'C', tests: makeTests(10) }, 60_000)).toBe(COMPILED + 120_000);
    for (const language of ['JS', 'TS'] as const) {
      expect(computeJudgeTimeoutMs({ language, tests: makeTests(10) }, 60_000)).toBe(RUNNER + 120_000);
    }
  });

  it('sums Java’s per-test limits, clamping huge values to the maximum', () => {
    expect(computeJudgeTimeoutMs({ language: 'JAVA', tests: makeTests(10, 5_000) }, 60_000)).toBe(COMPILED + 70_000);
    // Omitted language = Java; each test clamped to 15s.
    expect(computeJudgeTimeoutMs({ tests: makeTests(5, 999_999) }, 60_000)).toBe(COMPILED + 85_000);
  });

  it('honors minTimeoutMs as a floor', () => {
    expect(computeJudgeTimeoutMs({ language: 'JAVA', tests: makeTests(1, 2_000) }, 300_000)).toBe(300_000);
    expect(computeJudgeTimeoutMs({ language: 'JS', tests: [] }, 60_000)).toBe(RUNNER);
  });
});
