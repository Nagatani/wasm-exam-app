import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import { expect } from './expect.ts';
import {
  JUDGE_COMPILE_TIMEOUT_MS,
  JUDGE_NODE_RUNNER_BASE_MS,
  JUDGE_SLOT_WAIT_MS,
  computeJudgeTimeoutMs,
  JudgeError,
  runOnJudge,
  type JudgeRunRequest,
} from '../src/lib/judgeClient.ts';

function makeTests(count: number, timeLimitMs = 2_000): JudgeRunRequest['tests'] {
  return Array.from({ length: count }, (_, i) => ({ id: `tc-${i}`, stdin: '', timeLimitMs, memoryLimitMb: 128 }));
}

// What the judge may spend before the tests: the run-slot wait plus compiling
// (Java / C) or the JS/TS/Python runner's start-up budget, plus 5s slack; a
// killed program is run again, twice at most.
const COMPILED = JUDGE_SLOT_WAIT_MS + JUDGE_COMPILE_TIMEOUT_MS + 5_000; // 60s
const RUNNER = JUDGE_SLOT_WAIT_MS + JUDGE_NODE_RUNNER_BASE_MS + 5_000; // 130s

describe('computeJudgeTimeoutMs', () => {
  it('never gives up before the judge could: a 5-test Python TLE after a cold start', () => {
    // runner start-up + (5 + 2 reruns) × (15s + 2s)
    expect(computeJudgeTimeoutMs({ language: 'PYTHON', tests: makeTests(5) }, 60_000)).toBe(RUNNER + 7 * 17_000);
  });

  it('scales with the test count for C / JS / TS', () => {
    expect(computeJudgeTimeoutMs({ language: 'C', tests: makeTests(10) }, 60_000)).toBe(COMPILED + 120_000 + 2 * 12_000);
    for (const language of ['JS', 'TS'] as const) {
      expect(computeJudgeTimeoutMs({ language, tests: makeTests(10) }, 60_000)).toBe(RUNNER + 12 * 12_000);
    }
  });

  it('sums Java’s per-test limits, clamping huge values to the maximum', () => {
    expect(computeJudgeTimeoutMs({ language: 'JAVA', tests: makeTests(10, 5_000) }, 60_000)).toBe(COMPILED + 70_000 + 2 * 7_000);
    // Omitted language = Java; each test clamped to 15s.
    expect(computeJudgeTimeoutMs({ tests: makeTests(5, 999_999) }, 60_000)).toBe(COMPILED + 85_000 + 2 * 17_000);
  });

  it('honors minTimeoutMs as a floor', () => {
    expect(computeJudgeTimeoutMs({ language: 'JAVA', tests: makeTests(1, 2_000) }, 300_000)).toBe(300_000);
    expect(computeJudgeTimeoutMs({ language: 'JS', tests: [] }, 60_000)).toBe(RUNNER);
  });
});

describe('runOnJudge', () => {
  let server: Server | null = null;
  afterEach(async () => {
    delete process.env.JUDGE_URL;
    if (server) await new Promise((r) => server!.close(r));
    server = null;
  });

  // A stand-in judge answering every request with `status` and `body`;
  // returns what it received.
  async function judgeAnswering(status: number, body: string) {
    const received: unknown[] = [];
    server = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        received.push({ method: req.method, url: req.url, body: JSON.parse(data) });
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(body);
      });
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    process.env.JUDGE_URL = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    return received;
  }

  const request: JudgeRunRequest = { language: 'JAVA', code: 'x', tests: makeTests(1) };

  it('posts the request to /run and returns the judge’s reply', async () => {
    const reply = { compile: { ok: true, stderr: '' }, results: [] };
    const received = await judgeAnswering(200, JSON.stringify(reply));
    expect(await runOnJudge(request)).toEqual(reply);
    expect(received).toEqual([{ method: 'POST', url: '/run', body: request }]);
  });

  it('without JUDGE_URL: judge_not_configured', async () => {
    await expect(runOnJudge(request)).rejects.toThrow(new JudgeError('judge_not_configured'));
  });

  it('an error status becomes a JudgeError carrying the status and the start of the body', async () => {
    await judgeAnswering(503, '{"error":"judge_busy"}');
    await expect(runOnJudge(request)).rejects.toSatisfy(
      (err: unknown) => err instanceof JudgeError && err.message === 'judge_status_503: {"error":"judge_busy"}',
    );
  });

  it('a reply that isn’t the judge’s JSON is a JudgeError, not an unexpected error', async () => {
    await judgeAnswering(200, '<html>Bad Gateway</html>');
    await expect(runOnJudge(request)).rejects.toSatisfy(
      (err: unknown) => err instanceof JudgeError && err.message.startsWith('judge_bad_response'),
    );
    await new Promise((r) => server!.close(r));
    await judgeAnswering(200, '{"ok":true}');
    await expect(runOnJudge(request)).rejects.toSatisfy(
      (err: unknown) => err instanceof JudgeError && err.message.startsWith('judge_bad_response'),
    );
  });

  it('an unreachable judge is judge_unreachable', async () => {
    await judgeAnswering(200, '{}');
    const url = process.env.JUDGE_URL!;
    await new Promise((r) => server!.close(r));
    server = null;
    process.env.JUDGE_URL = url;
    await expect(runOnJudge(request)).rejects.toSatisfy(
      (err: unknown) => err instanceof JudgeError && err.message.startsWith('judge_unreachable'),
    );
  });
});
