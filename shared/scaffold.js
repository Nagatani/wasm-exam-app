// ねらいから問題枠を作る: the mark a placeholder task's statement carries
// where the teacher still has to write something. The frontend writes it into
// the skeleton (src/lib/learningUnits.ts); the publish check
// (server/src/lib/publishCheck.ts) warns while any remains.
export const SCAFFOLD_TODO_MARK = '【要記入】';

/** @param {string} text */
export function countScaffoldTodos(text) {
  return text.split(SCAFFOLD_TODO_MARK).length - 1;
}
