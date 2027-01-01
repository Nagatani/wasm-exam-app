import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { MAX_CODE_BYTES, MAX_JUDGE_REQUEST_BYTES } from '../../../judge/runner/shared/limits.js';

// A stand-in for the judge container (judge/Judge.java's protocol) so the
// integration suite exercises the real grading path — submit → GRADING →
// queue → judge → judgeSubmission() → SUBMITTED — without Docker. It runs
// nothing: a "program" is a JSON spec of what the run should look like (build
// one with fakeProgram()). Anything else prints nothing (→ WA). Real
// compile/run behavior is the `judge` suite's job (test/judge/).

export interface FakeProgram {
  // stdout per test case, in the request's order (the server sends test
  // cases ordered by `order`); a single string applies to every test.
  out?: string | string[];
  // Compile error with this stderr.
  ce?: string;
  // Every test case ends this way instead of printing.
  stage?: 'tle' | 'mle' | 're';
  // stderr of every test case.
  err?: string;
  // The files it leaves, by name.
  files?: Record<string, string>;
}

const PREFIX = '//fake-judge ';

export function fakeProgram(p: FakeProgram): string {
  return PREFIX + JSON.stringify(p);
}

function parseProgram(code: string): FakeProgram {
  if (!code.startsWith(PREFIX)) return {};
  try {
    return JSON.parse(code.slice(PREFIX.length)) as FakeProgram;
  } catch {
    return {};
  }
}

interface RunRequest {
  language?: string;
  code: string;
  tests: Array<{ id: string; stdin: string; files?: { name: string; content: string }[]; collect?: string[] }>;
}

function run(req: RunRequest) {
  const p = parseProgram(req.code);
  if (p.ce !== undefined) return { compile: { ok: false, stderr: p.ce }, results: [] };
  return {
    compile: { ok: true, stderr: '' },
    results: req.tests.map((t, i) => ({
      id: t.id,
      stdout: p.stage ? '' : Array.isArray(p.out) ? (p.out[i] ?? '') : (p.out ?? ''),
      stderr: p.err ?? '',
      exitCode: p.stage === 're' ? 1 : p.stage ? null : 0,
      timedOut: p.stage === 'tle',
      oom: p.stage === 'mle',
      timeMs: 1,
      ...(t.collect && { files: t.collect.map((name) => ({ name, content: p.files?.[name] ?? null })) }),
    })),
  };
}

export class FakeJudge {
  private server: http.Server | null = null;
  url = '';
  // While down, /health and /run answer 503 (a judge outage).
  down = false;
  runs: RunRequest[] = [];
  // While held, /run requests wait (to observe work in progress).
  private held: Promise<void> | null = null;
  private releaseHeld: (() => void) | null = null;

  // Hold every /run until the returned release() is called.
  hold(): () => void {
    this.held = new Promise<void>((resolve) => (this.releaseHeld = resolve));
    return () => this.release();
  }

  release(): void {
    this.releaseHeld?.();
    this.held = null;
    this.releaseHeld = null;
  }

  async start(): Promise<string> {
    this.server = http.createServer((req, res) => {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (this.down) return send(503, { error: 'down' });
      if (req.method === 'GET' && req.url === '/health') return send(200, { ok: true });
      if (req.method === 'POST' && req.url === '/run') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const raw = Buffer.concat(chunks);
          const body = JSON.parse(raw.toString('utf8')) as RunRequest;
          this.runs.push(body);
          // The size limits of Judge.java.
          if (raw.length > MAX_JUDGE_REQUEST_BYTES) return send(413, { error: 'request_too_large' });
          if (Buffer.byteLength(body.code) > MAX_CODE_BYTES) return send(400, { error: 'code_too_large' });
          void (this.held ?? Promise.resolve()).then(() => send(200, run(body)));
        });
        return;
      }
      send(404, { error: 'not_found' });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', () => resolve()));
    this.url = `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
    return this.url;
  }

  reset(): void {
    this.down = false;
    this.runs = [];
    this.release();
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
    this.server = null;
  }
}
