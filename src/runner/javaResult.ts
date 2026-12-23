import { OUTPUT_LIMIT_BYTES } from '../../judge/runner/shared/output.js';

// Turns Demitasse's JSON reply (run_with_stdin) into the runner shape the
// other browser languages use. Pure, so it is unit-tested without a worker.
//
// Demitasse (github.com/Nagatani/Demitasse) is a Java 25 subset compiler + VM in
// wasm. It is only the browser's 実行 / 自由入力で実行: practice submits and
// exam grading still run on the judge's JDK 25 (docs/languages.md).

export interface DemitasseDiagnostic {
  kind?: string;
  label?: string;
  file?: string | null;
  line?: number | null;
  column?: number | null;
  message?: string;
  exception?: string | null;
}

export type DemitasseReply =
  | { status: 'finished'; output?: string; stderr?: string; exit_code?: number; steps?: number }
  | { status: 'compile_error'; errors?: DemitasseDiagnostic[] }
  | { status: 'runtime_error'; output?: string; stderr?: string; error?: DemitasseDiagnostic }
  | { status: 'waiting_input'; output?: string; stderr?: string };

export interface JavaProgramRun {
  kind: 'run';
  ok: boolean;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  oom: boolean;
}

export type JavaRunResult = { kind: 'compile_error'; stderr: string } | JavaProgramRun;

// The file the source is compiled as, as on the judge (javac Main.java): a
// `public class` with another name is a compile error there, so Demitasse is
// given the name too (DemitasseSession.from_files).
export const JAVA_FILE_NAME = 'Main.java';
const FILE_NAME = JAVA_FILE_NAME;

// The default locale Demitasse runs with (set_locale). It must be the judge's
// JDK default, or a program that prints dates, weekdays, currency or
// String.format("%tA") without naming a locale differs between 実行 and grading.
// The judge starts java with -Duser.language=ja -Duser.country=JP (checked by
// server/test/runtimeParity.test.ts): ja_JP, as on a student's Japanese PC.
export const JAVA_LOCALE = 'ja-JP';

// Demitasse's non-Java stop reasons (its docs/wasm-api.md lists them); the
// others in `exception` are Java exception class names.
const STEP_LIMIT_EXCEPTION = 'StepLimitExceeded';
const OUTPUT_LIMIT_EXCEPTION = 'OutputLimitExceeded';

// Demitasse's output cap (set_limits). Far past the shared 64KB limit: a
// program that prints too much but ends is cut by clientRunner and is a RE,
// as on the judge. One that reaches this cap is printing endlessly — the
// judge keeps running it (its output already cut) until the time limit, so
// it is a TLE there, and here too.
export const JAVA_OUTPUT_CAP_BYTES = 128 * OUTPUT_LIMIT_BYTES;

export function interpretDemitasseReply(reply: DemitasseReply, source: string): JavaRunResult {
  if (reply.status === 'compile_error') {
    return { kind: 'compile_error', stderr: formatCompileErrors(reply.errors ?? [], source) };
  }
  const stdout = reply.output ?? '';
  const programStderr = reply.stderr ?? '';
  if (reply.status === 'finished') {
    const exitCode = reply.exit_code ?? 0;
    if (exitCode === 0) return run(true, stdout, programStderr);
    return run(false, stdout, joinLines(programStderr, `System.exit(${exitCode}) で終了しました（終了コード ${exitCode}）。`));
  }
  if (reply.status === 'waiting_input') {
    // run_with_stdin gives EOF at the end of the input, so this shouldn't
    // happen; never leave the student without an answer if it does.
    return run(false, stdout, joinLines(programStderr, '入力待ちのまま止まりました。'));
  }
  const error = reply.error ?? {};
  const message = error.message ?? '実行時エラーが発生しました。';
  if (error.exception === STEP_LIMIT_EXCEPTION) {
    return { ...run(false, stdout, joinLines(programStderr, '実行時間の上限を超えました。')), timedOut: true };
  }
  if (error.exception === OUTPUT_LIMIT_EXCEPTION) {
    const stderr = joinLines(programStderr, '出力が終わらないため止めました。無限ループになっていませんか？');
    return { ...run(false, stdout, stderr), timedOut: true };
  }
  const result = run(false, stdout, joinLines(programStderr, formatRuntimeError(error, message)));
  return error.exception === 'OutOfMemoryError' ? { ...result, oom: true } : result;
}

function run(ok: boolean, stdout: string, stderr: string): JavaProgramRun {
  return { kind: 'run', ok, stdout, stderr, timedOut: false, oom: false };
}

function joinLines(a: string, b: string): string {
  if (!a) return b;
  return a.endsWith('\n') ? a + b : `${a}\n${b}`;
}

// Shaped like a JDK trace's head, so the error explanation and
// runtimeErrorLine() (`(Main.java:N)`) read it the same way.
function formatRuntimeError(error: DemitasseDiagnostic, message: string): string {
  const head = error.exception
    ? `Exception in thread "main" ${error.exception}: ${message}`
    : `実行時エラー: ${message}`;
  return error.line ? `${head}\n\tat (${FILE_NAME}:${error.line})` : head;
}

// javac's layout (`Main.java:5: error: …`, the line, a caret), which
// parseCompileErrors() turns into editor markers; Demitasse's message stays
// Japanese.
export function formatCompileErrors(errors: DemitasseDiagnostic[], source: string): string {
  if (errors.length === 0) return 'コンパイルエラーが発生しました。';
  const lines = source.split('\n');
  const parts = errors.map((e) => {
    const label = e.label ? `${e.label}: ` : '';
    if (!e.line) return `${FILE_NAME}: error: ${label}${e.message ?? ''}`;
    const out = [`${FILE_NAME}:${e.line}: error: ${label}${e.message ?? ''}`];
    const text = lines[e.line - 1];
    if (text !== undefined) {
      out.push(text.replace(/\r$/, ''));
      if (e.column && e.column > 0) out.push(`${' '.repeat(e.column - 1)}^`);
    }
    return out.join('\n');
  });
  const count = errors.length === 1 ? '1 error' : `${errors.length} errors`;
  return `${parts.join('\n')}\n${count}`;
}
