import { capOutput } from '../../../judge/runner/shared/output.js';
import { codeField } from './judgeLimits.ts';
import type { Request, Response } from './web.ts';
import { z } from './schema.ts';
import type { TaskWithTestCases } from './taskQueries.ts';
import { judgeSubmission, type JudgeInput, type JudgeVerdict, type PerTestCaseResult } from './judge.ts';
import { isJudgeConfigured, runOnJudge, JudgeError } from './judgeClient.ts';
import { withJudgeSlot, QueueAbortedError, QueueRejectedError } from './executionQueue.ts';
import { judgeInputFromContainer, judgeTests } from './judgeInput.ts';
import { isServerExec } from './language.ts';
import { HttpError } from './http.ts';
import { MAX_TASK_FILES } from '../../../shared/taskFiles.js';

/**
 * Creates an AbortController tied to an HTTP request/response lifecycle so
 * a client disconnect before the response finishes aborts waiting judge jobs.
 * Uses `res.on('close')` guarded by `!res.writableEnded` (plus `req.on('aborted')`)
 * because Node >= 16 emits `req`'s `close` event as soon as the body is read.
 */
export function attachRequestAbort(
  req: Request,
  res: Response,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onAborted = () => controller.abort();
  const onResClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  req.on('aborted', onAborted);
  res.on('close', onResClose);
  const cleanup = () => {
    req.off('aborted', onAborted);
    res.off('close', onResClose);
  };
  return { signal: controller.signal, cleanup };
}

// Shared by the exam flow (server/src/routes/student.ts) and practice mode
// (server/src/routes/practice.ts) — both need to turn a student's request
// body into a judge-able { compileFailed, outcomes } input the exact same
// way, dispatching on whether the task's language runs in the browser
// (client reports outcomes) or in the judge container (server runs it).
// Extracted so neither flow reimplements or drifts from the other.

const outcomeSchema = z.object({
  testCaseId: z.string(),
  stage: z.enum(['success', 'runtime_error', 'tle', 'mle']),
  // Cut like the runners do: whatever a client sends, no more is judged or stored.
  stdout: z.string().transform(capOutput),
  timeMs: z.number().int().min(0).max(3_600_000).optional(),
  files: z
    .array(z.object({ name: z.string(), content: z.string().transform(capOutput).nullable() }))
    .max(MAX_TASK_FILES)
    .optional(),
});

const clientExecSchema = z.object({
  compileFailed: z.boolean(),
  outcomes: z.array(outcomeSchema),
});
export const serverExecSchema = z.object({
  code: codeField.refine((code) => code !== '', { message: 'code は必須です。' }),
});

// A run request the server answers with an error status (bad body, judge
// unavailable / busy, canceled). An HttpError, so errorHandler answers it.
class RunRequestError extends HttpError {}

// What a recorded practice submission keeps of each output: the history shows
// the code and the verdicts, and resubmitting is unlimited.
const MAX_STORED_OUTPUT_CHARS = 2000;

const cutForStore = (text: string) =>
  text.length <= MAX_STORED_OUTPUT_CHARS ? text : `${text.slice(0, MAX_STORED_OUTPUT_CHARS)}…`;

export function resultsToStore(results: PerTestCaseResult[]): PerTestCaseResult[] {
  return results.map((r) => ({
    ...r,
    actualOutput: cutForStore(r.actualOutput),
    ...(r.files && { files: r.files.map((f) => ({ ...f, content: f.content && cutForStore(f.content) })) }),
  }));
}

export type { TaskWithTestCases };

export interface ResolvedOutcomes {
  judgeInput: JudgeInput;
  compileStderr: string;
  // Java only (the judge ran it): the stderr of each test case that didn't
  // finish normally, capped, so the student's own page (and its in-browser
  // AI error explanation) can show what the exception was. The browser keeps
  // its own stderr for the other languages. Not secret: it comes from the
  // student's code and the test's input, and students are sent every input;
  // the judge never sees an expected output.
  runtimeStderr: Record<string, string>;
}

// Per test case; the head of a Java stack trace is the exception and its
// innermost frames.
export const MAX_RUNTIME_STDERR_CHARS = 2000;

// `previewOnly`: an ephemeral 実行 (the exam preview, practice's run), where
// a server-exec language (Java) may also bring the browser's own outcomes
// (Demitasse) — the verdict is only shown, never stored. A recorded submit
// passes false, so Java is always run on the judge from its source.
async function resolveOutcomes(
  body: unknown,
  task: TaskWithTestCases,
  userId: string,
  signal?: AbortSignal,
  previewOnly = false,
): Promise<ResolvedOutcomes> {
  const browserReported =
    !isServerExec(task.language) ||
    (previewOnly && typeof body === 'object' && body !== null && 'compileFailed' in body);
  if (browserReported) {
    const parsed = clientExecSchema.safeParse(body);
    if (!parsed.success) {
      throw new RunRequestError(400, parsed.error.issues[0]?.message ?? 'invalid_request');
    }
    return {
      judgeInput: { compileFailed: parsed.data.compileFailed, outcomes: parsed.data.outcomes },
      compileStderr: '',
      runtimeStderr: {},
    };
  }

  if (!isJudgeConfigured()) {
    throw new RunRequestError(503, 'この言語の実行環境が現在利用できません。');
  }
  const parsed = serverExecSchema.safeParse(body);
  if (!parsed.success) {
    throw new RunRequestError(400, parsed.error.issues[0]?.message ?? 'invalid_request');
  }

  const tests = judgeTests(task.testCases);

  let judgeResult;
  try {
    judgeResult = await withJudgeSlot(
      userId,
      () => runOnJudge({ code: parsed.data.code, tests }),
      { signal },
    );
  } catch (err) {
    if (err instanceof QueueAbortedError) {
      throw new RunRequestError(499, err.message);
    }
    if (err instanceof QueueRejectedError) {
      throw new RunRequestError(429, err.message);
    }
    if (err instanceof JudgeError) {
      throw new RunRequestError(
        502,
        '実行環境でエラーが発生しました。しばらくして再度お試しください。',
      );
    }
    throw err;
  }

  const judgeInput = judgeInputFromContainer(judgeResult);
  const runtimeStderr: Record<string, string> = {};
  for (const outcome of judgeInput.outcomes) {
    if (outcome.stage === 'success') continue;
    const stderr = judgeResult.results.find((r) => r.id === outcome.testCaseId)?.stderr ?? '';
    if (stderr.trim() !== '') runtimeStderr[outcome.testCaseId] = stderr.slice(0, MAX_RUNTIME_STDERR_CHARS);
  }
  return {
    judgeInput,
    compileStderr: judgeResult.compile.ok ? '' : judgeResult.compile.stderr,
    runtimeStderr,
  };
}

export interface RunAndJudgeResult {
  verdict: JudgeVerdict;
  compileStderr: string;
  runtimeStderr: Record<string, string>;
}

// The "run" both flows share — the exam preview (POST /api/student/tasks/:id/run)
// and practice's run and submit: resolve the outcomes from the request body
// (browser-reported, or run on the judge for Java; canceled if the client
// disconnects) and judge them with the task's settings. `previewOnly` as in
// resolveOutcomes. Throws RunRequestError.
export async function runAndJudge(
  req: Request,
  res: Response,
  task: TaskWithTestCases,
  userId: string,
  { previewOnly }: { previewOnly: boolean },
): Promise<RunAndJudgeResult> {
  const { signal, cleanup } = attachRequestAbort(req, res);
  let resolved: ResolvedOutcomes;
  try {
    resolved = await resolveOutcomes(req.body, task, userId, signal, previewOnly);
  } finally {
    cleanup();
  }
  const verdict = judgeSubmission(
    task.testCases,
    task.points,
    resolved.judgeInput,
    { mode: task.comparisonMode, floatTolerance: task.floatTolerance },
    task.allowPartialCredit,
  );
  return { verdict, compileStderr: resolved.compileStderr, runtimeStderr: resolved.runtimeStderr };
}
