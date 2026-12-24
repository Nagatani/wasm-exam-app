import { formatLocalDateTime } from './localDateTime.ts';
import { toCsv, UTF8_BOM } from './csv.ts';
import { sql } from './db.ts';
import type { Exam, ExamAttempt, Submission } from './dbTypes.ts';
import { listedStudents } from './audience.ts';
import {
  attemptDeadline,
  examAccommodations,
  NO_ACCOMMODATION,
  settleExpiredAttemptsForExam,
  settlingHeldUntil,
  studentClosesAt,
} from './attempts.ts';
import { examDevices } from './attemptDevices.ts';
import { orderForStudent } from './taskOrder.ts';
import { NO_MARKS } from './signalReviews.ts';
import { examNotices } from './examNotices.ts';
import { resultObjectives } from './examObjectives.ts';
import { attemptActivityTotals, EMPTY_SUMMARY } from './activityLog.ts';
import { latestAttemptMarks, SIGNAL_CSV_HEADER, signalCsvCells } from './attemptSignals.ts';
import type * as Api from '../../../shared/apiTypes.js';

// The rows as they are here, with `Date`s (JSON makes strings of them).
type StudentTaskCell = Api.StudentTaskCell<Date>;
type StudentResultRow = Api.StudentResultRow<Date>;
export type ExamResults = Api.ExamResults<Date>;

// Shared by the JSON dashboard endpoint and the CSV export so the two never
// drift apart. Lists every targeted student (not just ones who attempted this
// exam), then former enrollees who did. A student's grade is their **latest SUBMITTED attempt** — not their
// best — so this joins against that attempt's submissions only.
export async function getExamResults(examId: string): Promise<ExamResults | null> {
  const [examRow] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${examId}`;
  if (!examRow) {
    return null;
  }
  const tasks = await sql<Api.TaskResultColumn[]>`
    SELECT t.id, t.title, t."order", t.points, t."objectiveId",
      (SELECT count(*)::int FROM submissions s
       WHERE s."taskId" = t.id AND s."gradedAt" < t."gradingChangedAt") AS "staleCount"
    FROM tasks t WHERE t."examId" = ${examId} ORDER BY t."order", t.id`;
  const exam = { ...examRow, tasks };

  // A course-scoped exam is graded against its enrolled students only; an
  // unscoped one against every STUDENT (the pre-course behaviour).
  const students = await listedStudents(sql, exam);

  // Load the students' accommodations once and batch-settle any attempt whose
  // time is up, so auto-finalized results appear here rather than as "未提出".
  const accommodations = await examAccommodations(examId);
  await settleExpiredAttemptsForExam(exam, accommodations);

  const attempts = await sql<ExamAttempt[]>`
    SELECT * FROM exam_attempts WHERE "examId" = ${examId} AND status = 'SUBMITTED' ORDER BY "attemptNumber" DESC`;

  // At most one unfinished attempt per student: being answered or graded.
  const open = await sql<(ExamAttempt & { draftedTasks: number; lastSavedAt: Date | null })[]>`
    SELECT a.*, count(d.id)::int AS "draftedTasks", max(d."updatedAt") AS "lastSavedAt"
    FROM exam_attempts a LEFT JOIN task_drafts d ON d."attemptId" = a.id
    WHERE a."examId" = ${examId} AND a.status IN ('IN_PROGRESS', 'GRADING')
    GROUP BY a.id`;
  const openByStudent = new Map(open.map((a) => [a.studentId, a]));

  const latestByStudent = new Map<string, (typeof attempts)[number]>();
  const countByStudent = new Map<string, number>();
  for (const a of attempts) {
    countByStudent.set(a.studentId, (countByStudent.get(a.studentId) ?? 0) + 1);
    if (!latestByStudent.has(a.studentId)) {
      latestByStudent.set(a.studentId, a); // first seen = highest attemptNumber
    }
  }

  const attemptIds = [...latestByStudent.values()].map((a) => a.id);
  const submissions = attemptIds.length
    ? await sql<Omit<Submission, 'code' | 'results'>[]>`
        SELECT id, "studentId", "taskId", "overallStatus", score, "submittedAt",
          "keystrokeCount", "pasteCount", "pastedCharCount", "timeSpentSeconds"
        FROM submissions WHERE "attemptId" IN ${sql(attemptIds)}`
    : [];
  const commented = submissions.length
    ? await sql<{ submissionId: string }[]>`
        SELECT "submissionId" FROM submission_feedback
        WHERE "submissionId" IN ${sql(submissions.map((s) => s.id))}`
    : [];
  const commentedIds = new Set(commented.map((f) => f.submissionId));
  const activityByAttempt = await attemptActivityTotals(attemptIds);
  const devicesByStudent = await examDevices(examId);
  const marksOf = await latestAttemptMarks([examId]);
  const submissionByStudentTask = new Map<string, (typeof submissions)[number]>();
  for (const s of submissions) {
    submissionByStudentTask.set(`${s.studentId}:${s.taskId}`, s);
  }

  const studentRows: StudentResultRow[] = students.map((student) => {
    const attempt = latestByStudent.get(student.id) ?? null;
    const openAttempt = openByStudent.get(student.id) ?? null;
    const grading = openAttempt?.status === 'GRADING';
    const { extraMinutes, extraAttempts, lateClosesAt } = accommodations.get(student.id) ?? NO_ACCOMMODATION;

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
            hasFeedback: commentedIds.has(submission.id),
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
            hasFeedback: false,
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
      enrolled: student.enrolled,
      state: grading ? 'GRADING' : openAttempt ? 'IN_PROGRESS' : attempt ? 'SUBMITTED' : 'NOT_STARTED',
      inProgress:
        openAttempt && !grading
          ? {
              attemptNumber: openAttempt.attemptNumber,
              startedAt: openAttempt.startedAt,
              deadline:
                exam.timeLimitMinutes === null
                  ? null
                  : attemptDeadline(
                      openAttempt.startedAt,
                      exam.timeLimitMinutes,
                      studentClosesAt(exam.closesAt, lateClosesAt),
                      extraMinutes,
                    ),
              draftedTasks: openAttempt.draftedTasks,
              lastSavedAt: openAttempt.lastSavedAt,
            }
          : null,
      results,
      totalScore,
      lastSubmittedAt,
      startedAt,
      elapsedSeconds,
      attemptCount: (countByStudent.get(student.id) ?? 0) + (grading ? 1 : 0),
      grading,
      extraMinutes,
      extraAttempts,
      lateClosesAt,
      activity: attempt ? (activityByAttempt.get(attempt.id) ?? EMPTY_SUMMARY) : null,
      devices: devicesByStudent.get(student.id) ?? [],
      taskNumbers: exam.shuffleTasks
        ? orderForStudent(exam, student.id, exam.tasks).map((t) => exam.tasks.find((own) => own.id === t.id)!.order + 1)
        : null,
      gradedAttemptId: attempt?.id ?? null,
      gradedAttemptNumber: attempt?.attemptNumber ?? null,
      ...(attempt ? marksOf(attempt.id) : NO_MARKS),
    };
  });

  return {
    exam: {
      id: exam.id,
      title: exam.title,
      maxAttempts: exam.maxAttempts,
      closesAt: exam.closesAt,
      resultsReleased: exam.resultsReleased,
      solutionsReleased: exam.solutionsReleased,
      scoresHeld: exam.scoresHeld,
      shuffleTasks: exam.shuffleTasks,
    },
    notices: await examNotices(exam.id),
    settlingHeldUntil: settlingHeldUntil(),
    objectives: await resultObjectives(exam.id),
    tasks: exam.tasks,
    students: studentRows,
  };
}

// Numbered: two tasks may have the same title.
export const taskName = (t: { order: number; title: string }) => `${t.order + 1}. ${t.title}`;

export const ACTIVITY_CSV_HEADER = [
  'コピー・切り取り回数',
  '問題文などのコピー回数',
  'ページ内からの貼り付け回数',
  '外部からの貼り付け回数',
  '外部からの貼り付け文字数',
  '画面を離れた回数',
  '画面を離れた時間（秒）',
  '実行回数',
  '正解しなかった実行回数',
  '画面に戻った直後の貼り付け回数',
];

// The results CSV (GET /api/exams/:examId/results/csv): the summary columns
// (matching the dashboard's collapsed row) first, then the per-task detail
// (matching its accordion) appended at the tail. UTF-8 with a BOM for Excel.
// Scores stay numbers (0 for what wasn't handed in), so 受験状況 and the
// 判定 columns are what tells "took it and got 0" from "never took it".
export function examResultsCsv(results: ExamResults): { csv: string; asciiFilename: string; utf8Filename: string } {
  const header = [
    '学籍番号',
    '氏名',
    '試験名',
    ...results.tasks.map((t) => `${taskName(t)}（${t.points}点）`),
    '合計点',
    '満点',
    '受験状況',
    '受験回数',
    '提出日時',
    '所要時間（秒）',
    ...results.tasks.map((t) => `${taskName(t)}（判定）`),
    ...results.tasks.map((t) => `${taskName(t)}（解答時間・秒）`),
    ...results.tasks.map((t) => `${taskName(t)}（打鍵数）`),
    ...results.tasks.map((t) => `${taskName(t)}（貼り付け回数）`),
    ...results.tasks.map((t) => `${taskName(t)}（貼り付け文字数）`),
    '時間延長（分）',
    '追加受験（回）',
    '個別の受付終了',
    '履修',
    ...ACTIVITY_CSV_HEADER,
    '端末の数',
    '接続元の IP アドレス',
    ...SIGNAL_CSV_HEADER,
  ];

  const totalPoints = results.tasks.reduce((sum, t) => sum + t.points, 0);
  const number = (n: number | null) => (n !== null ? String(n) : '');
  const rows = results.students.map((student) => [
    student.studentNumber,
    student.displayName,
    results.exam.title,
    // While a newer attempt is graded, the previous one's points would sit
    // beside 採点中 as if they were its own.
    ...student.results.map((r) => (student.grading ? '' : String(r.score))),
    // Newest attempt still being graded on the judge (normally seconds).
    student.grading ? '採点中' : String(student.totalScore),
    String(totalPoints),
    ATTEMPT_STATE_LABEL[student.state],
    String(student.attemptCount),
    student.lastSubmittedAt ? formatLocalDateTime(student.lastSubmittedAt) : '',
    student.elapsedSeconds !== null ? String(student.elapsedSeconds) : '',
    ...student.results.map((r) => {
      if (student.grading) return '採点中';
      return r.status ?? (student.lastSubmittedAt ? '未提出' : '');
    }),
    ...student.results.map((r) => number(r.timeSpentSeconds)),
    ...student.results.map((r) => number(r.keystrokeCount)),
    ...student.results.map((r) => number(r.pasteCount)),
    ...student.results.map((r) => number(r.pastedCharCount)),
    String(student.extraMinutes),
    String(student.extraAttempts),
    student.lateClosesAt ? formatLocalDateTime(student.lateClosesAt) : '',
    student.enrolled ? '履修中' : '履修外',
    ...activityCsvCells(student.activity),
    ...deviceCsvCells(student),
    ...signalCsvCells(student),
  ]);

  return {
    csv: UTF8_BOM + toCsv([header, ...rows]),
    asciiFilename: `exam-results-${results.exam.id}.csv`,
    utf8Filename: `${results.exam.title}-成績.csv`,
  };
}

// Of the graded attempt, like the columns around them.
function deviceCsvCells({ devices, gradedAttemptNumber }: StudentResultRow): string[] {
  const own = devices.filter((d) => d.attemptNumber === gradedAttemptNumber);
  if (own.length === 0) return ['', ''];
  return [String(new Set(own.map((d) => d.device)).size), [...new Set(own.map((d) => d.ip))].filter(Boolean).join(' ')];
}

const ATTEMPT_STATE_LABEL: Record<Api.AttemptState, string> = {
  NOT_STARTED: '未受験',
  IN_PROGRESS: '受験中',
  GRADING: '採点中',
  SUBMITTED: '提出済み',
};

export function activityCsvCells(a: Api.ActivitySummary | null): string[] {
  if (!a) return ACTIVITY_CSV_HEADER.map(() => '');
  return [
    a.copyCount + a.cutCount,
    a.pageCopyCount,
    a.internalPasteCount,
    a.externalPasteCount,
    a.externalPastedChars,
    a.leaveCount,
    a.leaveSeconds,
    a.runCount,
    a.failedRunCount,
    a.pasteAfterLeaveCount,
  ].map(String);
}
