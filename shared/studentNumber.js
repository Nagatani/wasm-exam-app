// 学籍番号: one form for what a person types, a roster holds and the server
// stores. Imported by the browser (login, rosters) and the server (every
// route that takes one).
export const STUDENT_NUMBER_PATTERN = /^[a-zA-Z0-9_-]{3,32}$/;

export const STUDENT_NUMBER_MESSAGE =
  '学籍番号は半角の英数字・ハイフン・アンダースコアで、3〜32文字で入力してください。';

/**
 * Full-width characters (an IME left on) become half-width, dashes an IME
 * types become "-", and surrounding spaces go. Upper / lower case is kept
 * as typed; compare with studentNumberKey().
 *
 * @param {string} text
 */
export function normalizeStudentNumber(text) {
  return text.replace(/[\u2010-\u2015\u2212\u30FC\uFF0D\uFF70]/g, '-').normalize('NFKC').trim();
}

/**
 * What identifies the account: upper and lower case are the same number (the
 * database's unique index is on lower("studentNumber")).
 *
 * @param {string} studentNumber normalized
 */
export function studentNumberKey(studentNumber) {
  return studentNumber.toLowerCase();
}
