import fs from 'node:fs/promises';
import path from 'node:path';
import { sql } from './db.ts';
import type { Exam } from './dbTypes.ts';
import { examTasks, withChildren } from './taskQueries.ts';
import { notFound } from './http.ts';
import { isServerExec } from './language.ts';
import { isJudgeConfigured } from './judgeClient.ts';
import { LANGUAGE_NAME } from './language.ts';
import { UPLOADS_DIR, UPLOADS_URL_PREFIX } from './uploads.ts';
import { OUTPUT_LIMIT_BYTES, outputBytes } from '../../../judge/runner/shared/output.js';
import { MAX_TASK_INPUT_BYTES } from '../../../judge/runner/shared/limits.js';
import { TASK_INPUT_LIMIT_TEXT, testInputBytes } from './judgeLimits.ts';
import { SCAFFOLD_TODO_MARK, countScaffoldTodos } from '../../../shared/scaffold.js';
import { FILE_LANGUAGES, FILE_LANGUAGES_LABEL } from '../../../shared/taskFiles.js';
import { examObjectives } from './examObjectives.ts';
import { weakGrading } from './weakGrading.ts';
import { currentSolutionCheck } from './solutionCheck.ts';

export interface PublishIssue {
  level: 'error' | 'warn';
  message: string;
  taskId?: string;
}

// Pre-publish sanity check (GET /api/exams/:examId/publish-check) — things a
// teacher usually wants to fix before making an exam visible to students.
// Advisory only; publishing isn't blocked.
export async function getPublishIssues(examId: string): Promise<PublishIssue[]> {
  const [examRow] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${examId}`;
  if (!examRow) throw notFound('試験が見つかりません。');
  const exam = { ...examRow, tasks: await withChildren(sql, await examTasks(sql, examId)) };

  const issues: PublishIssue[] = [];
  if (exam.mode === 'EXAM' && exam.timeLimitMinutes == null) {
    issues.push({ level: 'error', message: '制限時間が設定されていません。' });
  }
  if (exam.tasks.length === 0) {
    issues.push({ level: 'error', message: '問題が1つも登録されていません。' });
  }

  if (exam.courseId) {
    const [course] = await sql<{ archived: boolean; students: number }[]>`
      SELECT "archivedAt" IS NOT NULL AS archived,
        (SELECT count(*)::int FROM enrollments e WHERE e."courseId" = c.id) AS students
      FROM courses c WHERE id = ${exam.courseId}`;
    if (course?.students === 0) {
      issues.push({ level: 'warn', message: 'クラスに受講者がいないため、公開してもだれにも表示されません。' });
    }
    if (course?.archived) {
      issues.push({ level: 'error', message: 'クラスがアーカイブされているため、公開しても生徒には表示されません。' });
    }
  }

  const uploadPrefix = `${UPLOADS_URL_PREFIX}/`;
  const uploadRefRe = /\/uploads\/([^\s)"'<>?#]+)/g;

  let totalPoints = 0;
  const unverified: number[] = [];
  for (const [index, t] of exam.tasks.entries()) {
    totalPoints += t.points;
    const label = `問題「${t.title}」`;
    if (t.testCases.length === 0) {
      issues.push({ level: 'error', taskId: t.id, message: `${label}: テストケースがありません。` });
    } else if (!t.testCases.some((tc) => tc.isSample)) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: サンプルテストケースがありません（生徒に入出力例が表示されません）。`,
      });
    } else if (t.testCases.every((tc) => tc.isSample)) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: テストケースがすべてサンプルです（期待される出力がすべて生徒に見えます）。`,
      });
    }
    if (t.points === 0) {
      issues.push({ level: 'warn', taskId: t.id, message: `${label}: 配点が0点です。` });
    }
    if (t.statementMarkdown.trim() === '') {
      issues.push({ level: 'warn', taskId: t.id, message: `${label}: 問題文が空です。` });
    } else if (countScaffoldTodos(t.statementMarkdown) > 0) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: 問題文に未記入の箇所（${SCAFFOLD_TODO_MARK}）が残っています。`,
      });
    }
    const solution = t.solutions.find((s) => s.language === t.language && s.code.trim() !== '');
    if (!solution) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: ${LANGUAGE_NAME[t.language]} の解答例が登録されていません。`,
      });
    } else {
      if (t.starterCode?.trim() === solution.code.trim()) {
        issues.push({
          level: 'warn',
          taskId: t.id,
          message: `${label}: 初期コードが解答例と同じです（生徒は何も書かずに正解できます）。`,
        });
      }
      const check = currentSolutionCheck(t, solution);
      if (check && check.passed < check.total) {
        issues.push({
          level: 'error',
          taskId: t.id,
          message: `${label}: 解答例が、テストケース ${check.total} 件のうち ${check.total - check.passed} 件で正解になりませんでした。`,
        });
      } else if (!check && t.testCases.length > 0) {
        unverified.push(index + 1);
      }
    }
    if (t.testCases.some((tc) => outputBytes(tc.expectedOutput) > OUTPUT_LIMIT_BYTES)) {
      issues.push({
        level: 'error',
        taskId: t.id,
        message: `${label}: 期待される出力が ${OUTPUT_LIMIT_BYTES / 1024}KB を超えるテストケースがあります（出力の上限を超えるため、誰も正解できません）。`,
      });
    }
    // Imported or saved before the limit was checked on save.
    if (testInputBytes(t.testCases) > MAX_TASK_INPUT_BYTES) {
      issues.push({
        level: 'error',
        taskId: t.id,
        message: `${label}: テストケースの入力が大きすぎて採点できません（${TASK_INPUT_LIMIT_TEXT}）。`,
      });
    }
    if (!FILE_LANGUAGES.includes(t.language) && t.testCases.some((tc) => tc.files.length + tc.expectedFiles.length > 0)) {
      issues.push({
        level: 'error',
        taskId: t.id,
        message: `${label}: テストケースにファイルがありますが、ファイルを使えるのは ${FILE_LANGUAGES_LABEL} の問題だけです。`,
      });
    }
    if (t.testCases.some((tc) => tc.expectedOutput.trim() === '' && tc.expectedFiles.length === 0)) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: 期待される出力が空のテストケースがあります。`,
      });
    }
    if (new Set(t.testCases.map((tc) => JSON.stringify([tc.input, tc.files]))).size < t.testCases.length) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: 入力が重複しているテストケースがあります。`,
      });
    }
    if (t.comparisonMode === 'FLOAT' && t.testCases.some((tc) => !/-?\d/.test(tc.expectedOutput))) {
      issues.push({
        level: 'warn',
        taskId: t.id,
        message: `${label}: 比較モードが「数値許容誤差」ですが、数値を含まない期待出力があります。`,
      });
    }
    for (const message of weakGrading(t)) issues.push({ level: 'warn', taskId: t.id, message: `${label}: ${message}` });
    // EXAM without a judge gets one exam-level error below instead.
    if (exam.mode === 'PRACTICE' && isServerExec(t.language) && !isJudgeConfigured()) {
      issues.push({
        level: 'error',
        taskId: t.id,
        message: `${label}: Java の実行環境（judge）が未設定のため、この問題は受験できません。`,
      });
    }

    // Check `/uploads/<filename>` image references in statementMarkdown against UPLOADS_DIR.
    const checkedUploads = new Set<string>();
    for (const match of t.statementMarkdown.matchAll(uploadRefRe)) {
      const rawRef = match[1];
      if (!rawRef || checkedUploads.has(rawRef)) continue;
      checkedUploads.add(rawRef);
      const safeName = path.basename(rawRef);
      const resolved = path.resolve(UPLOADS_DIR, safeName);
      const isSafe =
        safeName === rawRef &&
        safeName !== '.' &&
        safeName !== '..' &&
        resolved.startsWith(UPLOADS_DIR + path.sep);
      let exists = false;
      if (isSafe) {
        try {
          await fs.access(resolved);
          exists = true;
        } catch {
          exists = false;
        }
      }
      if (!exists) {
        issues.push({
          level: 'error',
          taskId: t.id,
          message: `${label}: 問題文で参照されている画像が見つかりません（${uploadPrefix}${rawRef}）。`,
        });
      }
    }
  }
  // 学習のねらい that no task serves (the list is the teacher's plan).
  const servedObjectives = new Set(exam.tasks.map((t) => t.objectiveId));
  for (const o of await examObjectives(sql, examId)) {
    if (!servedObjectives.has(o.id)) {
      issues.push({
        level: 'warn',
        message: `ねらい「${o.description}」に対応する問題がありません。`,
      });
    }
  }
  // One line for all of them: a new or imported exam has every task here.
  if (unverified.length > 0) {
    issues.push({
      level: 'warn',
      message: `解答例を今のテストケースで検証していない問題があります（${unverified.map((n) => `問題${n}`).join('、')}）。「問題」タブの「…」→「全問題の解答例を一括検証」で確かめられます。`,
    });
  }
  if (exam.tasks.length > 0 && totalPoints === 0) {
    issues.push({ level: 'warn', message: '合計配点が0点です。' });
  }
  // An EXAM is always graded on the judge (lib/grading.ts): without one,
  // final submits are recorded but stay 採点中 until a judge is configured.
  // PRACTICE submits of C/JS/TS/Python are judged from the browser's outcomes,
  // so a practice set only needs the judge for Java (per-task error above).
  if (exam.mode === 'EXAM' && !isJudgeConfigured()) {
    issues.push({
      level: 'error',
      message:
        '採点サーバー（judge）が未設定のため、この試験は採点できません（提出は受け付けますが「採点中」のままになります）。JUDGE_URL を設定してください。',
    });
  }
  if (exam.mode === 'PRACTICE' && exam.dueAt) {
    if (exam.opensAt && exam.dueAt <= exam.opensAt) {
      issues.push({ level: 'error', message: '目安の期限が公開開始日時より前（または同時）です。' });
    } else if (exam.dueAt.getTime() < Date.now()) {
      issues.push({ level: 'warn', message: '目安の期限が既に過去です。' });
    }
  }
  if (exam.mode === 'EXAM') {
    if (exam.opensAt && exam.closesAt && exam.closesAt.getTime() <= exam.opensAt.getTime()) {
      issues.push({ level: 'error', message: '受付終了日時が公開開始日時より前（または同時）です。' });
    }
    const windowMinutes = exam.opensAt && exam.closesAt ? (exam.closesAt.getTime() - exam.opensAt.getTime()) / 60_000 : 0;
    if (exam.timeLimitMinutes && windowMinutes > 0 && windowMinutes < exam.timeLimitMinutes) {
      issues.push({
        level: 'warn',
        message: `受付開始から受付終了まで ${Math.floor(windowMinutes)} 分しかなく、制限時間の ${exam.timeLimitMinutes} 分を使い切れません（受付終了で自動的に提出されます）。`,
      });
    }
    if (exam.closesAt && exam.closesAt.getTime() < Date.now()) {
      issues.push({ level: 'warn', message: '受付終了日時が既に過去です。' });
    }
  }

  return issues;
}
