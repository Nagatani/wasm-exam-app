import type { Db } from './db.ts';
import type { Exam, Task, User } from './dbTypes.ts';
import { recordAudit } from './auditLog.ts';
import { formatLocalDateTime } from './localDateTime.ts';

// 操作履歴 of edits that change what students get or are graded by: a task's
// content and test cases, an exam's schedule and limits. Only once students
// may be affected (published, or with records) — authoring a draft would fill
// the history. Which field changed, with short values; never a text of the
// task, a code or the 開始の合言葉.

const onOff = (v: boolean) => (v ? 'あり' : 'なし');
const COMPARISON = {
  EXACT: '完全一致',
  TRIM_TRAILING_WS: '行末の空白を無視',
  IGNORE_BLANK_LINES: '空行を無視',
  FLOAT: '数値の誤差を許容',
  IGNORE_CASE: '大文字と小文字を区別しない',
} as const;

function changes<T extends object>(before: T, after: T, fields: Partial<Record<keyof T, readonly [string, ((value: never) => string)?]>>): string[] {
  return Object.entries(fields).flatMap(([key, field]) => {
    const [label, show] = field as [string, ((value: unknown) => string)?];
    const [a, b] = [before[key as keyof T], after[key as keyof T]];
    if (JSON.stringify(a) === JSON.stringify(b)) return [];
    return [show ? `${label} ${show(a)} → ${show(b)}` : label];
  });
}

export function describeTaskChange(before: Task, after: Task): string[] {
  return changes(before, after, {
    title: ['タイトル'],
    statementMarkdown: ['問題文'],
    starterCode: ['初期コード'],
    language: ['言語', (v: string) => v],
    points: ['配点', (v: number) => `${v}点`],
    comparisonMode: ['比較方法', (v: keyof typeof COMPARISON) => COMPARISON[v]],
    floatTolerance: ['許容誤差', (v: number) => String(v)],
    allowPartialCredit: ['部分点', onOff],
    explanationMarkdown: ['解説'],
    solutionAfterSolved: ['正解後の解答例', onOff],
  });
}

const time = (v: Date | null) => (v ? formatLocalDateTime(v).slice(0, 16) : 'なし');

export async function auditExamChange(tx: Db, user: User, before: Exam, after: Exam): Promise<void> {
  const detail = changes(before, after, {
    timeLimitMinutes: ['制限時間', (v: number | null) => (v === null ? 'なし' : `${v}分`)],
    maxAttempts: ['受験可能回数', (v: number | null) => (v === null ? '無制限' : `${v}回`)],
    opensAt: ['受付開始', time],
    closesAt: ['受付終了', time],
    dueAt: ['目安の期限', time],
    practiceDuringExam: ['受験中の演習・自由に試す・過去の結果', (v: boolean) => (v ? '開ける' : '開けない')],
    shuffleTasks: ['問題の順番', (v: boolean) => (v ? '生徒ごとに変える' : '全員同じ')],
    startCode: ['開始の合言葉'],
  });
  if (before.courseId !== after.courseId) {
    const names = await tx<{ id: string; name: string }[]>`
      SELECT id, name FROM courses WHERE id IN (${before.courseId}, ${after.courseId})`;
    const name = (id: string | null) => (id === null ? '全生徒' : `「${names.find((c) => c.id === id)?.name ?? ''}」`);
    detail.push(`対象クラス ${name(before.courseId)} → ${name(after.courseId)}`);
  }
  if (detail.length === 0) return;
  const [affected] = await tx`
    SELECT 1 FROM exams WHERE id = ${after.id} AND (
      ${before.status} = 'PUBLISHED' OR EXISTS (SELECT 1 FROM exam_attempts WHERE "examId" = ${after.id}))`;
  if (affected) {
    await recordAudit(tx, user, { action: 'EXAM_SETTINGS', examId: after.id, detail: detail.join('、') });
  }
}

/** `what` was done to the task (nothing is written for an empty list). */
export async function auditTaskChange(tx: Db, user: User, taskId: string, what: string[]): Promise<void> {
  if (what.length === 0) return;
  const [task] = await tx<{ examId: string; title: string; order: number }[]>`
    SELECT t."examId", t.title, t."order" FROM tasks t JOIN exams e ON e.id = t."examId"
    WHERE t.id = ${taskId} AND (
      e.status = 'PUBLISHED'
      OR EXISTS (SELECT 1 FROM submissions s WHERE s."taskId" = t.id)
      OR EXISTS (SELECT 1 FROM practice_submissions p WHERE p."taskId" = t.id))`;
  if (!task) return;
  await recordAudit(tx, user, {
    action: 'TASK_CHANGED',
    examId: task.examId,
    detail: `問題${task.order + 1}「${task.title}」 ${what.join('、')}`,
  });
}

/** `テストケース 3 → 5件` when their number changed around `change`. */
export async function auditTestCaseCount<T>(tx: Db, user: User, taskId: string, label: string, change: () => Promise<T>): Promise<T> {
  const count = async () =>
    (await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM test_cases WHERE "taskId" = ${taskId}`)[0]!.n;
  const before = await count();
  const result = await change();
  await auditTaskChange(tx, user, taskId, [`テストケースを${label}（${before} → ${await count()}件）`]);
  return result;
}
