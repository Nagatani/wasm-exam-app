import { sql } from './db.ts';
import type { Exam, SubmissionStatus } from './dbTypes.ts';
import { listedStudents } from './audience.ts';
import { isRegradeTarget, isStale } from './practiceRegrade.ts';
import { practiceActivityTotals } from './activityLog.ts';
import type * as Api from '../../../shared/apiTypes.js';
import { practiceMarks, SIGNAL_CSV_HEADER, signalCsvCells } from './attemptSignals.ts';
import { ACTIVITY_CSV_HEADER, activityCsvCells, taskName } from './examResults.ts';
import { resultObjectives } from './examObjectives.ts';
import { toCsv, UTF8_BOM } from './csv.ts';
import { formatLocalDateTime } from './localDateTime.ts';

// Teacher-facing overview of a PRACTICE-mode exam ("演習の状況"). Practice has
// no attempts and unlimited resubmission (PracticeSubmission is append-only),
// so instead of a grade this reports activity: per task how many students
// tried / solved it, and per student per task their submission count, best
// score, whether they ever got AC, and when they last submitted.

type PracticeStudentTaskCell = Api.PracticeStudentTaskCell<Date>;
type PracticeStudentRow = Api.PracticeStudentRow<Date>;
export type PracticeStats = Api.PracticeStats<Date>;

export type PracticeStatsResult =
  | { ok: true; stats: PracticeStats }
  | { ok: false; reason: 'not_found' | 'not_practice' };

export async function getPracticeStats(examId: string): Promise<PracticeStatsResult> {
  const [examRow] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${examId}`;
  if (!examRow) return { ok: false, reason: 'not_found' };
  const examTasks = await sql<{ id: string; title: string; order: number; points: number; staleCount: number; objectiveId: string | null }[]>`
    SELECT t.id, t.title, t."order", t.points, t."objectiveId",
      (SELECT count(*)::int FROM practice_submissions p
       WHERE p."taskId" = t.id AND ${isStale(sql)} AND ${isRegradeTarget(sql)}) AS "staleCount"
    FROM tasks t WHERE t."examId" = ${examId} ORDER BY t."order", t.id`;
  const exam = { ...examRow, tasks: examTasks };
  if (exam.mode !== 'PRACTICE') return { ok: false, reason: 'not_practice' };

  // Same audience rule as the exam grade dashboard (getExamResults).
  const audience = await listedStudents(sql, exam);
  const enrolledIds = new Set(audience.filter((u) => u.enrolled).map((u) => u.id));

  const taskIds = exam.tasks.map((t) => t.id);
  const submissions = taskIds.length
    ? await sql<{ taskId: string; studentId: string; overallStatus: SubmissionStatus; score: number; submittedAt: Date }[]>`
        SELECT "taskId", "studentId", "currentStatus" AS "overallStatus", "currentScore" AS score, "submittedAt"
        FROM practice_submissions
        WHERE "taskId" IN ${sql(taskIds)} ORDER BY "submittedAt"`
    : [];

  // (studentId, taskId) → running aggregate; submissions are in time order, so
  // the last one seen is the latest.
  const cells = new Map<string, PracticeStudentTaskCell>();
  const key = (studentId: string, taskId: string) => `${studentId}:${taskId}`;
  for (const s of submissions) {
    const k = key(s.studentId, s.taskId);
    const cell = cells.get(k) ?? {
      taskId: s.taskId,
      submissionCount: 0,
      solved: false,
      attemptsToSolve: null,
      solvedAt: null,
      bestScore: null,
      lastStatus: null,
      lastSubmittedAt: null,
    };
    cell.submissionCount += 1;
    if (s.overallStatus === 'AC' && !cell.solved) {
      cell.solved = true;
      cell.attemptsToSolve = cell.submissionCount;
      cell.solvedAt = s.submittedAt;
    }
    cell.bestScore = Math.max(cell.bestScore ?? 0, s.score);
    cell.lastStatus = s.overallStatus;
    cell.lastSubmittedAt = s.submittedAt;
    cells.set(k, cell);
  }

  const tasks: Api.PracticeTaskStats[] = exam.tasks.map((t) => {
    // The same students as the audience: a teacher's own tries and former
    // enrollees don't count.
    const forTask = [...enrolledIds].flatMap((id) => cells.get(key(id, t.id)) ?? []);
    return {
      ...t,
      submissionCount: forTask.reduce((n, c) => n + c.submissionCount, 0),
      submitterCount: forTask.length,
      solvedCount: forTask.filter((c) => c.solved).length,
    };
  });

  const activityByStudent = await practiceActivityTotals(examId);
  const marksOf = await practiceMarks([examId]);
  const students: PracticeStudentRow[] = audience.map((u) => {
    const row = exam.tasks.map(
      (t) =>
        cells.get(key(u.id, t.id)) ?? {
          taskId: t.id,
          submissionCount: 0,
          solved: false,
          attemptsToSolve: null,
          solvedAt: null,
          bestScore: null,
          lastStatus: null,
          lastSubmittedAt: null,
        },
    );
    const last = row
      .map((c) => c.lastSubmittedAt)
      .filter((d): d is Date => d !== null)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    return {
      id: u.id,
      studentNumber: u.studentNumber,
      displayName: u.displayName,
      enrolled: u.enrolled,
      tasks: row,
      solvedCount: row.filter((c) => c.solved).length,
      submissionCount: row.reduce((n, c) => n + c.submissionCount, 0),
      lastSubmittedAt: last ?? null,
      onTimeCount: exam.dueAt ? row.filter((c) => c.solvedAt && c.solvedAt <= exam.dueAt!).length : null,
      activity: activityByStudent.get(u.id) ?? null,
      ...marksOf(examId, u.id),
    };
  });

  return {
    ok: true,
    stats: {
      exam: { id: exam.id, title: exam.title, courseId: exam.courseId, dueAt: exam.dueAt },
      objectives: await resultObjectives(exam.id),
      tasks,
      students,
    },
  };
}

// The practice set as a CSV (GET /api/exams/:examId/practice-stats/csv):
// how far each student got rather than points, which practice doesn't grade.
export function practiceStatsCsv(stats: PracticeStats): { csv: string; asciiFilename: string; utf8Filename: string } {
  const header = [
    '学籍番号',
    '氏名',
    '演習名',
    '正解した問題数',
    ...(stats.exam.dueAt ? ['期限内に正解した問題数'] : []),
    '問題数',
    '提出回数',
    '最終提出日時',
    ...stats.tasks.map((t) => `${taskName(t)}（状況）`),
    ...stats.tasks.map((t) => `${taskName(t)}（提出回数）`),
    ...stats.tasks.map((t) => `${taskName(t)}（正解までの回数）`),
    ...stats.tasks.map((t) => `${taskName(t)}（正解した日時）`),
    '履修',
    ...ACTIVITY_CSV_HEADER,
    ...SIGNAL_CSV_HEADER,
  ];
  const rows = stats.students.map((s) => [
    s.studentNumber,
    s.displayName,
    stats.exam.title,
    String(s.solvedCount),
    ...(s.onTimeCount === null ? [] : [String(s.onTimeCount)]),
    String(stats.tasks.length),
    String(s.submissionCount),
    s.lastSubmittedAt ? formatLocalDateTime(s.lastSubmittedAt) : '',
    ...s.tasks.map((c) => (c.solved ? '正解' : c.submissionCount > 0 ? '未正解' : '未着手')),
    ...s.tasks.map((c) => String(c.submissionCount)),
    ...s.tasks.map((c) => (c.attemptsToSolve !== null ? String(c.attemptsToSolve) : '')),
    ...s.tasks.map((c) => (c.solvedAt ? formatLocalDateTime(c.solvedAt) : '')),
    s.enrolled ? '履修中' : '履修外',
    ...activityCsvCells(s.activity),
    ...signalCsvCells(s),
  ]);
  return {
    csv: UTF8_BOM + toCsv([header, ...rows]),
    asciiFilename: `practice-stats-${stats.exam.id}.csv`,
    utf8Filename: `${stats.exam.title}-演習の状況.csv`,
  };
}
