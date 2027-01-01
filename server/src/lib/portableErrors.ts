import type { Issue } from './schema.ts';
import { isPortableExamsFormat, PORTABLE_EXAMS_FORMAT, PORTABLE_TASK_FORMAT } from './taskPortable.ts';

// Why an exported file (JSON, possibly edited by hand) can't be imported, in
// terms of what the teacher sees in it.

const FIELD_LABEL: Record<string, string> = {
  title: 'タイトル（title）',
  statementMarkdown: '問題文（statementMarkdown）',
  explanationMarkdown: '解説（explanationMarkdown）',
  language: '言語（language）',
  starterCode: '初期コード（starterCode）',
  points: '配点（points）',
  comparisonMode: '比較方法（comparisonMode）',
  floatTolerance: '許容誤差（floatTolerance）',
  allowPartialCredit: '部分点（allowPartialCredit）',
  testCases: 'テストケース（testCases）',
  solutions: '解答例（solutions）',
  tasks: '問題（tasks）',
  exam: '試験の設定（exam）',
  input: '入力（input）',
  expectedOutput: '期待される出力（expectedOutput）',
  files: '入力ファイル（files）',
  expectedFiles: '期待するファイル（expectedFiles）',
  timeLimitMinutes: '制限時間（timeLimitMinutes）',
  exams: '試験・演習（exams）',
  opensAt: '公開開始日時（opensAt）',
  closesAt: '受付終了日時（closesAt）',
  dueAt: '目安の期限（dueAt）',
  startCode: '開始の合言葉（startCode）',
};

const ITEM_LABEL: Record<string, (n: number) => string> = {
  exams: (n) => `${n}件目の試験・演習`,
  tasks: (n) => `${n}問目`,
  testCases: (n) => `テストケース${n}`,
  solutions: (n) => `解答例${n}`,
  objectives: (n) => `ねらい${n}`,
  images: (n) => `画像${n}`,
  tags: (n) => `タグ${n}`,
};

/** A message for the file's kind being wrong, or null when it is `expected`. */
function wrongFormat(raw: unknown, expected: string): string | null {
  const format = (raw as { format?: unknown } | null)?.format;
  const ofExams = isPortableExamsFormat(format);
  if (format === expected || (ofExams && expected === PORTABLE_EXAMS_FORMAT)) return null;
  if (ofExams) {
    return 'これは試験・演習のファイルです。「試験・演習」のページの「インポート」で読み込んでください。';
  }
  if (format === PORTABLE_TASK_FORMAT) {
    return 'これは問題のファイルです。取り込みたい試験を開き、「問題バンクから追加」の「JSONファイルからインポート」で読み込んでください。';
  }
  return 'このシステムから書き出したファイルではないようです（format の値が正しくありません）。';
}

export function portableImportError(raw: unknown, expected: string, issue: Issue | undefined): string {
  const format = wrongFormat(raw, expected);
  if (format) return format;
  if (!issue) return 'ファイルの形式が正しくありません。';
  const { path, message } = issue;
  const where: string[] = [];
  let field = '';
  for (const [i, key] of path.entries()) {
    if (typeof key === 'number') {
      where.push(ITEM_LABEL[String(path[i - 1])]?.(key + 1) ?? `${key + 1}件目`);
      field = '';
    } else {
      field = FIELD_LABEL[key] ?? key;
    }
  }
  // A default message starts with the whole path (tasks.2.points…).
  const joined = path.join('.');
  const text = joined !== '' && message.startsWith(joined) ? `${field}${message.slice(joined.length)}` : message;
  return `ファイルを読み込めませんでした。${where.length > 0 ? `${where.join('の')}：` : ''}${text}`;
}
