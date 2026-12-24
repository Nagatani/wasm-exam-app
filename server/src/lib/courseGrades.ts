import { sql } from './db.ts';
import type { AttemptStatus, Course, ExamMode, ExamStatus, SubmissionStatus } from './dbTypes.ts';
import { notFound } from './http.ts';
import { SIGNALS, type SignalGroup } from '../../../shared/attemptSignals.js';
import { latestAttemptMarks, practiceMarks } from './attemptSignals.ts';
import { NO_MARKS } from './signalReviews.ts';
import { isRegradeTarget, isStale } from './practiceRegrade.ts';
import { groupBy } from './taskQueries.ts';
import { toCsv, UTF8_BOM } from './csv.ts';
import type * as Api from '../../../shared/apiTypes.js';

// 成績一覧: a course's students × its exams and practice sets, over the whole
// term. The rules are those of each exam's own page (examResults.ts,
// practiceStats.ts): the latest graded attempt counts, former enrollees with
// records come last (履修外) and stay out of the averages, a disabled account
// is listed only for its records. お試し試験 are left out. No overall grade is
// worked out: how to weigh them is each course's own decision.

export type CourseGrades = Api.CourseGrades<Date>;
type Cell = Api.CourseGradeCell<Date>;

interface ItemRow {
  id: string;
  title: string;
  mode: ExamMode;
  status: ExamStatus;
  notYetOpen: boolean;
  dueAt: Date | null;
  taskCount: number;
  totalPoints: number;
  staleCount: number;
  pendingClaims: number;
  gradingCount: number;
}

interface AttemptRow {
  id: string;
  examId: string;
  studentId: string;
  attemptNumber: number;
  status: AttemptStatus;
  score: number;
  submittedAt: Date | null;
}

const markedCount = (cells: Cell[], group: SignalGroup) =>
  cells.filter((c) => c.signals.some((s) => !s.reviewed && SIGNALS[s.kind].group === group)).length;

const percent1 = (value: number) => Math.round(value * 1000) / 10;

export async function getCourseGrades(courseId: string): Promise<CourseGrades> {
  const [course] = await sql<Course[]>`SELECT * FROM courses WHERE id = ${courseId}`;
  if (!course) throw notFound('クラスが見つかりません。');

  // Unpublished ones only when someone took them: closing an exam by making
  // it private must not take it off the term's grades.
  const exams = await sql<ItemRow[]>`
    SELECT e.id, e.title, e.mode, e.status, COALESCE(e."opensAt" > now(), FALSE) AS "notYetOpen", e."dueAt",
      (SELECT count(*)::int FROM tasks t WHERE t."examId" = e.id) AS "taskCount",
      (SELECT COALESCE(sum(points), 0)::int FROM tasks t WHERE t."examId" = e.id) AS "totalPoints",
      (SELECT count(*)::int FROM submissions s JOIN tasks t ON t.id = s."taskId"
        WHERE t."examId" = e.id AND s."gradedAt" < t."gradingChangedAt")
      + (SELECT count(*)::int FROM practice_submissions p JOIN tasks t ON t.id = p."taskId"
        WHERE t."examId" = e.id AND ${isStale(sql)} AND ${isRegradeTarget(sql)}) AS "staleCount",
      (SELECT count(*)::int FROM code_claims c JOIN exam_attempts a ON a.id = c."attemptId"
        WHERE a."examId" = e.id AND c.status = 'PENDING') AS "pendingClaims",
      (SELECT count(*)::int FROM exam_attempts a WHERE a."examId" = e.id AND a.status = 'GRADING') AS "gradingCount"
    FROM exams e
    WHERE e."courseId" = ${courseId} AND NOT e."isTrial"
      AND (e.status = 'PUBLISHED'
        OR EXISTS (SELECT 1 FROM exam_attempts a WHERE a."examId" = e.id)
        OR EXISTS (SELECT 1 FROM practice_submissions p JOIN tasks t ON t.id = p."taskId" WHERE t."examId" = e.id))
    ORDER BY COALESCE(e."opensAt", e."publishedAt", e."createdAt"), e.id`;
  const ids = exams.map((e) => e.id);

  const [students, attempts, practice, attemptMarks, setMarks] = await Promise.all([
    sql<{ id: string; studentNumber: string; displayName: string; enrolled: boolean; disabled: boolean }[]>`
      SELECT * FROM (
        SELECT u.id, u."studentNumber", u."displayName", u."disabledAt" IS NOT NULL AS disabled,
          EXISTS (SELECT 1 FROM enrollments e WHERE e."courseId" = ${courseId} AND e."userId" = u.id) AS enrolled
        FROM users u WHERE u.role = 'STUDENT'
      ) s ORDER BY enrolled DESC, "studentNumber"`,
    ids.length
      ? sql<AttemptRow[]>`
          SELECT id, "examId", "studentId", "attemptNumber", status, COALESCE(score, 0) AS score, "submittedAt"
          FROM exam_attempts WHERE "examId" IN ${sql(ids)} ORDER BY "attemptNumber"`
      : [],
    ids.length
      ? sql<{ examId: string; studentId: string; submissions: number; solved: number; onTime: number; last: Date }[]>`
          SELECT t."examId", p."studentId", sum(p.submissions)::int AS submissions,
            (count(*) FILTER (WHERE p.solved))::int AS solved,
            (count(*) FILTER (WHERE p."solvedAt" <= e."dueAt"))::int AS "onTime", max(p.last) AS last
          FROM (
            SELECT "taskId", "studentId", count(*) AS submissions, bool_or("currentStatus" = 'AC') AS solved,
              min("submittedAt") FILTER (WHERE "currentStatus" = 'AC') AS "solvedAt", max("submittedAt") AS last
            FROM practice_submissions
            WHERE "taskId" IN (SELECT id FROM tasks WHERE "examId" IN ${sql(ids)})
            GROUP BY "taskId", "studentId"
          ) p JOIN tasks t ON t.id = p."taskId" JOIN exams e ON e.id = t."examId"
          GROUP BY t."examId", p."studentId"`
      : [],
    latestAttemptMarks(exams.filter((e) => e.mode === 'EXAM').map((e) => e.id)),
    practiceMarks(exams.filter((e) => e.mode === 'PRACTICE').map((e) => e.id)),
  ]);

  const key = (examId: string, studentId: string) => `${examId}:${studentId}`;
  const attemptsOf = groupBy(attempts, (a) => key(a.examId, a.studentId));
  const practiceOf = new Map(practice.map((p) => [key(p.examId, p.studentId), p]));
  const withRecords = new Set([...attempts, ...practice].map((r) => r.studentId));

  const cellOf = (exam: ItemRow, studentId: string): Cell => {
    if (exam.mode === 'PRACTICE') {
      const work = practiceOf.get(key(exam.id, studentId));
      return {
        state: work ? 'SUBMITTED' : 'NOT_STARTED',
        score: null,
        solved: work?.solved ?? 0,
        solvedOnTime: exam.dueAt ? (work?.onTime ?? 0) : null,
        submissionCount: work?.submissions ?? 0,
        lastSubmittedAt: work?.last ?? null,
        ...setMarks(exam.id, studentId),
      };
    }
    const taken = attemptsOf.get(key(exam.id, studentId)) ?? [];
    const graded = taken.filter((a) => a.status === 'SUBMITTED').at(-1);
    return {
      state: taken.at(-1)?.status ?? 'NOT_STARTED',
      score: graded?.score ?? null,
      solved: null,
      solvedOnTime: null,
      submissionCount: taken.filter((a) => a.status !== 'IN_PROGRESS').length,
      lastSubmittedAt: graded?.submittedAt ?? null,
      ...(graded ? attemptMarks(graded.id) : NO_MARKS),
    };
  };

  const rows = students
    .filter((s) => (s.enrolled && !s.disabled) || withRecords.has(s.id))
    .map((s) => {
      const cells = exams.map((e) => cellOf(e, s.id));
      return {
        id: s.id,
        studentNumber: s.studentNumber,
        displayName: s.displayName,
        enrolled: s.enrolled,
        disabled: s.disabled,
        // What came after someone left isn't missing.
        missingCount: s.disabled ? 0 : cells.filter((c, i) => c.state === 'NOT_STARTED' && !exams[i].notYetOpen).length,
        checkCount: markedCount(cells, 'CHECK'),
        supportCount: markedCount(cells, 'SUPPORT'),
        cells,
      };
    });

  return {
    course: { id: course.id, name: course.name, term: course.term, archived: course.archivedAt !== null },
    items: exams.map(({ status, ...exam }, i) => {
      const cells = rows
        .filter((r) => r.enrolled && !(r.disabled && r.cells[i].state === 'NOT_STARTED'))
        .map((r) => r.cells[i]);
      const rates =
        exam.mode === 'EXAM'
          ? cells.flatMap((c) => (c.score !== null && exam.totalPoints > 0 ? [c.score / exam.totalPoints] : []))
          : cells.flatMap((c) => (exam.taskCount > 0 ? [c.solved! / exam.taskCount] : []));
      return {
        ...exam,
        published: status === 'PUBLISHED',
        averageRate: rates.length ? percent1(rates.reduce((a, b) => a + b, 0) / rates.length) : null,
      };
    }),
    students: rows,
  };
}

/** One student's row of it, with every attempt, the comments and each practice task. */
export async function getCourseStudentRecord(
  courseId: string,
  studentId: string,
): Promise<Api.CourseStudentRecord<Date>> {
  const grades = await getCourseGrades(courseId);
  const row = grades.students.find((s) => s.id === studentId);
  if (!row) throw notFound('このクラスに、この生徒の記録はありません。');
  const ids = grades.items.map((e) => e.id);
  const [attempts, comments, tasks, results] = ids.length
    ? await Promise.all([
        sql<(Omit<AttemptRow, 'id' | 'studentId' | 'score'> & { score: number | null; feedback: string | null })[]>`
          SELECT "examId", "attemptNumber", status, score, "submittedAt", feedback FROM exam_attempts
          WHERE "studentId" = ${studentId} AND "examId" IN ${sql(ids)} ORDER BY "attemptNumber"`,
        sql<{ examId: string; attemptNumber: number; taskOrder: number; taskTitle: string; comment: string }[]>`
          SELECT s."examId", a."attemptNumber", t."order" AS "taskOrder", t.title AS "taskTitle", f.comment
          FROM submission_feedback f
          JOIN submissions s ON s.id = f."submissionId"
          JOIN exam_attempts a ON a.id = s."attemptId"
          JOIN tasks t ON t.id = s."taskId"
          WHERE s."studentId" = ${studentId} AND s."examId" IN ${sql(ids)}
          ORDER BY a."attemptNumber", t."order"`,
        sql<{ examId: string; order: number; title: string; submissionCount: number; solved: boolean }[]>`
          SELECT t."examId", t."order", t.title, count(p.id)::int AS "submissionCount",
            COALESCE(bool_or(p."currentStatus" = 'AC'), FALSE) AS solved
          FROM tasks t JOIN exams e ON e.id = t."examId"
          LEFT JOIN practice_submissions p ON p."taskId" = t.id AND p."studentId" = ${studentId}
          WHERE e.mode = 'PRACTICE' AND e.id IN ${sql(ids)}
          GROUP BY t.id ORDER BY t."order", t.id`,
        // The attempt that counts: the latest graded one.
        sql<{ examId: string; order: number; title: string; points: number; status: SubmissionStatus | null; score: number }[]>`
          SELECT t."examId", t."order", t.title, t.points, s."overallStatus" AS status, COALESCE(s.score, 0) AS score
          FROM (
            SELECT DISTINCT ON ("examId") id, "examId" FROM exam_attempts
            WHERE "studentId" = ${studentId} AND status = 'SUBMITTED' AND "examId" IN ${sql(ids)}
            ORDER BY "examId", "attemptNumber" DESC
          ) a
          JOIN tasks t ON t."examId" = a."examId"
          LEFT JOIN submissions s ON s."attemptId" = a.id AND s."taskId" = t.id
          ORDER BY t."order", t.id`,
      ])
    : [[], [], [], []];
  const strip = <T extends { examId: string }>(list: T[], examId: string) =>
    list.filter((x) => x.examId === examId).map(({ examId: _examId, ...rest }) => rest);
  const { cells, ...student } = row;
  const at = grades.students.indexOf(row);
  const neighbour = (i: number) => {
    const s = grades.students[i];
    return s ? { id: s.id, displayName: s.displayName } : null;
  };
  return {
    previous: neighbour(at - 1),
    next: neighbour(at + 1),
    course: grades.course,
    student,
    items: grades.items.map((item, i) => ({
      ...item,
      cell: cells[i],
      attempts: strip(attempts, item.id).map((a) => ({ ...a, score: a.status === 'SUBMITTED' ? (a.score ?? 0) : null })),
      comments: strip(comments, item.id),
      tasks: strip(tasks, item.id),
      results: strip(results, item.id),
    })),
  };
}

const STATE_LABEL: Record<Api.AttemptState, string> = {
  NOT_STARTED: '未受験',
  IN_PROGRESS: '受験中',
  GRADING: '採点中',
  SUBMITTED: '提出済み',
};

// Like an exam's own CSV: scores stay numbers (0 for what wasn't taken) and
// 状況 tells "0 points" from "never taken"; empty while being graded.
export function courseGradesCsv(grades: CourseGrades): { csv: string; asciiFilename: string; utf8Filename: string } {
  const header = [
    '学籍番号',
    '氏名',
    '履修',
    '未提出の数',
    ...grades.items.flatMap((e) =>
      e.mode === 'EXAM'
        ? [`${e.title}（得点）`, `${e.title}（満点）`, `${e.title}（得点率・%）`, `${e.title}（状況）`]
        : [`${e.title}（正解数）`, ...(e.dueAt ? [`${e.title}（期限内の正解数）`] : []), `${e.title}（問題数）`, `${e.title}（提出回数）`],
    ),
    '要確認の試験・演習の数',
    '支援の試験・演習の数',
  ];
  const rows = grades.students.map((s) => [
    s.studentNumber,
    s.displayName,
    s.enrolled ? '履修中' : '履修外',
    String(s.missingCount),
    ...grades.items.flatMap((e, i) => {
      const c = s.cells[i];
      if (e.mode === 'PRACTICE') {
        return [String(c.solved), ...(e.dueAt ? [String(c.solvedOnTime)] : []), String(e.taskCount), String(c.submissionCount)];
      }
      const score = c.score ?? 0;
      return [
        c.state === 'GRADING' ? '' : String(score),
        String(e.totalPoints),
        c.state === 'GRADING' || e.totalPoints === 0 ? '' : String(percent1(score / e.totalPoints)),
        STATE_LABEL[c.state],
      ];
    }),
    String(s.checkCount),
    String(s.supportCount),
  ]);
  return {
    csv: UTF8_BOM + toCsv([header, ...rows]),
    asciiFilename: `course-grades-${grades.course.id}.csv`,
    utf8Filename: `${grades.course.name}-成績一覧.csv`,
  };
}
