// The files of a test case (FILE_LANGUAGES only): what lies in the program's folder
// when it starts (`files`) and what it must leave there (`expectedFiles`).
// Each is { name, content } with UTF-8 text.
import { OUTPUT_LIMIT_BYTES, outputBytes } from '../judge/runner/shared/output.js';

/** The languages whose tasks can have files. */
export const FILE_LANGUAGES = ['C', 'JAVA', 'PYTHON'];
export const FILE_LANGUAGES_LABEL = 'C・Java・Python';

export const MAX_TASK_FILES = 5;
export const MAX_FILE_NAME_LENGTH = 100;
// A program's file is read up to the output limit, so an expected one can't
// be longer either; the same for the input files keeps the rule to one number.
export const MAX_FILE_BYTES = OUTPUT_LIMIT_BYTES;

// Usable on a student's Windows PC too, and the same on the judge and in the
// browser: no absolute path, no `..`, no control or reserved characters.
const SEGMENT = /^[^\p{Cc}\p{Surrogate}\\/:*?"<>|]+$/u;

/** Why `name` can't be a file's name, or null. */
export function fileNameProblem(name) {
  if (name === '') return 'ファイル名を入力してください。';
  if (name.length > MAX_FILE_NAME_LENGTH) return `ファイル名は${MAX_FILE_NAME_LENGTH}文字以内にしてください。`;
  const ok = name
    .split('/')
    .every((s) => SEGMENT.test(s) && s !== '.' && s !== '..' && s === s.trim() && !s.endsWith('.'));
  return ok
    ? null
    : `ファイル名「${name}」は使えません（「data.txt」「data/in.txt」のような相対パスにしてください。「..」や \\ : * ? " < > | は使えません）。`;
}

/** Why `files` can't be saved as one of a test case's lists, or null. */
export function taskFilesProblem(files) {
  if (files.length > MAX_TASK_FILES) return `ファイルは、1つのテストケースにつき入力・期待それぞれ ${MAX_TASK_FILES} 個までです。`;
  for (const { name, content } of files) {
    const problem = fileNameProblem(name);
    if (problem) return problem;
    if (outputBytes(content) > MAX_FILE_BYTES) return `ファイル「${name}」が大きすぎます（${MAX_FILE_BYTES / 1024}KB まで）。`;
  }
  // Case doesn't tell two files apart on Windows and macOS.
  const names = files.map((f) => f.name.toLowerCase());
  if (new Set(names).size < names.length) return '同じ名前のファイルが複数あります。';
  const folder = files.find((f) => names.some((n) => n.startsWith(`${f.name.toLowerCase()}/`)));
  return folder ? `「${folder.name}」が、ファイルとフォルダーの両方の名前になっています。` : null;
}

/** Whether two lists hold the same files in the same order. */
export function sameFiles(a, b) {
  return a.length === b.length && a.every((f, i) => f.name === b[i].name && f.content === b[i].content);
}

/** `text` with the files written below it, where there is only room for one text. */
export function withFiles(text, files) {
  if (!files || files.length === 0) return text;
  const parts = files.map((f) => `【ファイル ${f.name}】\n${f.content ?? '（作られていません）'}`);
  return [text.replace(/\n+$/, ''), ...parts].filter((p) => p !== '').join('\n');
}
