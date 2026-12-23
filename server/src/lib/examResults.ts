import { formatLocalDateTime } from './localDateTime.ts';
import { toCsv, UTF8_BOM } from './csv.ts';
import { sql } from './db.ts';
import type { Exam, ExamAttempt, ExamAttemptGrant, ExamTimeExtension, Submission, SubmissionStatus } from './dbTypes.ts';
import { audienceStudents } from './audience.ts';
import { settleExpiredAttemptsForExam } from './attempts.ts';
import { attemptActivityTotals, type ActivitySummary } from './activityLog.ts';

export interface TaskColumn {
  id: string;
  title: string;
  order: number;
  points: number;
}

export interface StudentTaskCell {
  taskId: string;
  status: SubmissionStatus | null;
  score: number;
  submittedAt: Date | null;
  keystrokeCount: number | null;
  pasteCount: number | null;
  pastedCharCount: number | null;
  // Wall-clock seconds spent on this specific task's page before submitting
  // it, distinct from `elapsedSeconds` on the student row (which spans the
  // whole attempt from start to final submission).
  timeSpentSeconds: number | null;
}

export interface StudentResultRow {
  id: string;
  studentNumber: string;
  displayName: string;
  results: StudentTaskCell[];
  totalScore: number;
  lastSubmittedAt: Date | null;
  startedAt: Date | null;
  // Wall-clock time from the start of the graded attempt to its final
  // submission. null until the student has a submitted attempt.
  elapsedSeconds: number | null;
  // How many times this student has submitted this exam (finished attempts).
  attemptCount: number;
  // Per-student time accommodation (minutes; 0 if none).
  extraMinutes: number;
  // Per-student extra attempts on top of the exam's maxAttempts (0 if none).
  extraAttempts: number;
  // The student's newest attempt is submitted and still being graded on the
  // judge (lib/grading.ts). The row's cells/score still show the previous
  // graded attempt (if any) until grading finishes, normally within seconds.
  grading: boolean;
  // 操作の記録 of the graded attempt, summed over its tasks (lib/activityLog);
  // null without a submitted attempt.
  activity: ActivitySummary | null;
}

export interface ExamResults {
  exam: { id: string; title: string; maxAttempts: number | null };
  tasks: TaskColumn[];
  students: StudentResultRow[];
}

// Shared by the JSON dashboard endpoint and the CSV export so the two never
// drift apart. Lists every STUDENT account (not just ones who attempted this
// exam). A student's grade is their **latest SUBMITTED attempt** — not their
// best — so this joins against that attempt's submissions only.
export async function getExamResults(examId: string): Promise<ExamResults | null> {
  const [examRow] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${examId}`;
  if (!examRow) {
    return null;
  }
  const tasks = await sql<TaskColumn[]>`
    SELECT id, title, "order", points FROM tasks WHERE "examId" = ${examId} ORDER BY "order", id`;
  const exam = { ...examRow, tasks };

  // A course-scoped exam is graded against its enrolled students only; an
  // unscoped one against every STUDENT (the pre-course behaviour).
  const students = await audienceStudents(sql, exam.courseId);

  // Load per-student time extensions once and batch-settle any attempt whose
  // time is up, so auto-finalized results appear here rather than as "未提出".
  const extensions = await sql<ExamTimeExtension[]>`SELECT * FROM exam_time_extensions WHERE "examId" = ${examId}`;
  const extraByStudent = new Map(extensions.map((e) => [e.studentId, e.extraMinutes]));
  await settleExpiredAttemptsForExam(exam, extraByStudent);

  const attempts = await sql<ExamAttempt[]>`
    SELECT * FROM exam_attempts WHERE "examId" = ${examId} AND status = 'SUBMITTED' ORDER BY "attemptNumber" DESC`;

  const gradingAttempts = await sql<{ studentId: string }[]>`
    SELECT "studentId" FROM exam_attempts WHERE "examId" = ${examId} AND status = 'GRADING'`;
  const gradingStudents = new Set(gradingAttempts.map((a) => a.studentId));

  const latestByStudent = new Map<string, (typeof attempts)[number]>();
  const countByStudent = new Map<string, number>();
  for (const a of attempts) {
    countByStudent.set(a.studentId, (countByStudent.get(a.studentId) ?? 0) + 1);
    if (!latestByStudent.has(a.studentId)) {
      latestByStudent.set(a.studentId, a); // first seen = highest attemptNumber
    }
  }

  const grants = await sql<ExamAttemptGrant[]>`SELECT * FROM exam_attempt_grants WHERE "examId" = ${examId}`;
  const extraAttemptsByStudent = new Map(grants.map((g) => [g.studentId, g.extraAttempts]));

  const attemptIds = [...latestByStudent.values()].map((a) => a.id);
  const submissions = attemptIds.length
    ? await sql<Submission[]>`SELECT * FROM submissions WHERE "attemptId" IN ${sql(attemptIds)}`
    : [];
  const activityByAttempt = await attemptActivityTotals(attemptIds);
  const submissionByStudentTask = new Map<string, (typeof submissions)[number]>();
  for (const s of submissions) {
    submissionByStudentTask.set(`${s.studentId}:${s.taskId}`, s);
  }

  const studentRows: StudentResultRow[] = students.map((student) => {
    const attempt = latestByStudent.get(student.id) ?? null;

    const results: StudentTaskCell[] = exam.tasks.map((task) => {
      const submission = submissionByStudentTask.get(`${student.id}:${task.id}`);
      return submission
        ? {
            taskId: task.id,
            status: submission.overallStatus,
            score: submission.score,
            submittedAt: submission.submittedAt,
            keystrokeCount: submission.keystrokeCount,
            pasteCount: submission.pasteCount,
            pastedCharCount: submission.pastedCharCount,
            timeSpentSeconds: submission.timeSpentSeconds,
          }
        : {
            taskId: task.id,
            status: null,
            score: 0,
            submittedAt: null,
            keystrokeCount: null,
            pasteCount: null,
            pastedCharCount: null,
            timeSpentSeconds: null,
          };
    });

    const totalScore =
      attempt?.score ?? results.reduce((sum, r) => sum + r.score, 0);
    const lastSubmittedAt = attempt?.submittedAt ?? null;
    const startedAt = attempt?.startedAt ?? null;
    const elapsedSeconds =
      startedAt && lastSubmittedAt
        ? Math.max(0, Math.round((lastSubmittedAt.getTime() - startedAt.getTime()) / 1000))
        : null;

    return {
      id: student.id,
      studentNumber: student.studentNumber,
      displayName: student.displayName,
      results,
      totalScore,
      lastSubmittedAt,
      startedAt,
      elapsedSeconds,
      attemptCount: (countByStudent.get(student.id) ?? 0) + (gradingStudents.has(student.id) ? 1 : 0),
      grading: gradingStudents.has(student.id),
      extraMinutes: extraByStudent.get(student.id) ?? 0,
      extraAttempts: extraAttemptsByStudent.get(student.id) ?? 0,
      activity: attempt ? (activityByAttempt.get(attempt.id) ?? emptyActivity()) : null,
    };
  });

  return {
    exam: { id: exam.id, title: exam.title, maxAttempts: exam.maxAttempts },
    tasks: exam.tasks,
    students: studentRows,
  };
}

function emptyActivity(): ActivitySummary {
  return {
    copyCount: 0,
    cutCount: 0,
    pageCopyCount: 0,
    internalPasteCount: 0,
    externalPasteCount: 0,
    externalPastedChars: 0,
    leaveCount: 0,
    leaveSeconds: 0,
    droppedEvents: 0,
  };
}

// The results CSV (GET /api/exams/:examId/results/csv): the summary columns
// (matching the dashboard's collapsed row) first, then the per-task detail
// (matching its accordion) appended at the tail. UTF-8 with a BOM for Excel.
export function examResultsCsv(results: ExamResults): { csv: string; asciiFilename: string; utf8Filename: string } {
  const header = [
    '学籍番号',
    '氏名',
    '試験名',
    ...results.tasks.map((t) => t.title),
    '合計点',
    '受験回数',
    '提出日時',
    '所要時間（秒）',
    ...results.tasks.map((t) => `${t.title}（解答時間・秒）`),
    ...results.tasks.map((t) => `${t.title}（打鍵数）`),
    'コピー・切り取り回数',
    '問題文などのコピー回数',
    'ページ内からの貼り付け回数',
    '外部からの貼り付け回数',
    '外部からの貼り付け文字数',
    '画面を離れた回数',
    '画面を離れた時間（秒）',
  ];

  const rows = results.students.map((student) => [
    student.studentNumber,
    student.displayName,
    results.exam.title,
    ...student.results.map((r) => String(r.score)),
    // Newest attempt still being graded on the judge (normally seconds).
    student.grading ? '採点中' : String(student.totalScore),
    String(student.attemptCount),
    student.lastSubmittedAt ? formatLocalDateTime(student.lastSubmittedAt) : '',
    student.elapsedSeconds !== null ? String(student.elapsedSeconds) : '',
    ...student.results.map((r) => (r.timeSpentSeconds !== null ? String(r.timeSpentSeconds) : '')),
    ...student.results.map((r) => (r.keystrokeCount !== null ? String(r.keystrokeCount) : '')),
    ...activityCsvCells(student.activity),
  ]);

  return {
    csv: UTF8_BOM + toCsv([header, ...rows]),
    asciiFilename: `exam-results-${results.exam.id}.csv`,
    utf8Filename: `${results.exam.title}-成績.csv`,
  };
}

function activityCsvCells(a: ActivitySummary | null): string[] {
  if (!a) return ['', '', '', '', '', '', ''];
  return [
    a.copyCount + a.cutCount,
    a.pageCopyCount,
    a.internalPasteCount,
    a.externalPasteCount,
    a.externalPastedChars,
    a.leaveCount,
    a.leaveSeconds,
  ].map(String);
}
