// What to tell the student when a C program ended abnormally: the runtime
// itself writes nothing to stderr, so without this the error would be empty.
// (The judge runs the program under Node, which prints its own trap message;
// the verdict is RE either way.)

// abort() — also a failed assert(), which prints its own line first.
const ABORT_EXIT_CODE = 134;

/**
 * The WebAssembly trap's own message ("divide by zero") when the SDK's error
 * says the program trapped; null for any other failure (the runtime's, not the
 * student's). The SDK reports a trap as
 * `command execution failed: RuntimeError: js: divide by zero\n<stack>`.
 */
export function trapMessage(sdkError: string): string | null {
  return /\b(?:RuntimeError|RangeError): (?:js: )?(.+)/.exec(sdkError)?.[1].trim() ?? null;
}

function trapCause(trap: string): string {
  if (/divide by zero|remainder by zero/.test(trap)) return '0 で割り算（または余りの計算）をしています。';
  if (/out of bounds/.test(trap)) {
    // A runaway recursion runs off the end of the stack the same way.
    return '配列の範囲外や無効なポインタへのアクセス、または終わらない再帰（スタックあふれ）が考えられます。';
  }
  if (/call stack/.test(trap)) return '終わらない再帰（スタックあふれ）が考えられます。';
  return (
    '0 での割り算、配列の範囲外へのアクセス、終わらない再帰（スタックあふれ）、' +
    `メモリの確保しすぎなどが考えられます（${trap}）。`
  );
}

export function withExitExplanation(stderr: string, exitCode: number | null, trap: string | null = null): string {
  const note =
    trap !== null
      ? `プログラムが実行時エラーで異常終了しました。${trapCause(trap)}`
      : exitCode === ABORT_EXIT_CODE
        ? 'プログラムが途中で強制終了しました（abort() が呼ばれたか、assert の条件が成り立ちませんでした）。'
        : `プログラムが終了コード ${exitCode} で終了しました（main が 0 以外を返したか、exit(${exitCode}) が呼ばれました）。` +
          '正常に終わるときは 0 を返してください。';
  return stderr.trim() === '' ? note : `${stderr.replace(/\n*$/, '')}\n${note}`;
}
