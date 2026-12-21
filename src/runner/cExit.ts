// The SDK reports a trap — division by zero, an access outside memory, a
// stack overflow, an allocation past the memory cap — only as exit status 45,
// with nothing on stderr, so without this line the student would see an
// empty error. (The judge runs the program under Node, which names the trap;
// the verdict is RE either way.)
export const C_TRAP_EXIT_CODE = 45;

export function withExitExplanation(stderr: string, exitCode: number | null): string {
  const note =
    exitCode === C_TRAP_EXIT_CODE || exitCode === null
      ? 'プログラムが実行時エラーで異常終了しました。0 での割り算、配列の範囲外へのアクセス、' +
        '終わらない再帰（スタックあふれ）、メモリの確保しすぎなどが考えられます。'
      : `プログラムが終了コード ${exitCode} で終了しました（main が 0 以外を返したか、exit(${exitCode}) が呼ばれました）。` +
        '正常に終わるときは 0 を返してください。';
  return stderr.trim() === '' ? note : `${stderr.replace(/\n*$/, '')}\n${note}`;
}
