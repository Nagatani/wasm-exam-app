import { sql } from './db.ts';
import type { AttemptStatus, Course, ExamMode, ExamStatus } from './dbTypes.ts';
import { groupBy } from './taskQueries.ts';

// Teacher dashboard overview: aggregates per-course exam scores/submission rates
// and practice completion progress in a fixed number of queries (no N+1).
// Archived courses and their exams are left out.

export interface CourseExamAnalytics {
  id: string;
  title: string;
  taskCount: number;
  totalPoints: number;
  submittedCount: number;
  gradingCount: number;
  avgScore: number | null;
  avgRate: number | null; // 0..100
  submissionRate: number; // 0..100
}

export interface CoursePracticeAnalytics {
  id: string;
  title: string;
  taskCount: number;
  totalPoints: number;
  activeStudentCount: number;
  completedStudentCount: number;
  avgProgressRate: number; // 0..100 across target students
  totalSubmissions: number;
}

export interface CourseDashboardSummary {
  id: string | null; // null = course-unscoped ("共通（全員対象）")
  name: string;
  term: string | null;
  studentCount: number;
  exams: CourseExamAnalytics[];
  practices: CoursePracticeAnalytics[];
}

export interface TeacherDashboardSummary {
  overview: {
    totalCourses: number;
    totalStudents: number;
    publishedExams: number;
    publishedPractices: number;
    draftCount: number;
  };
  courses: CourseDashboardSummary[];
}

async function loadCourses(): Promise<(Course & { enrollments: { userId: string }[] })[]> {
  const courses = await sql<Course[]>`SELECT * FROM courses WHERE "archivedAt" IS NULL ORDER BY term DESC, name`;
  const enrollments = await sql<{ courseId: string; userId: string }[]>`SELECT "courseId", "userId" FROM enrollments`;
  const byCourse = groupBy(enrollments, (e) => e.courseId);
  return courses.map((c) => ({ ...c, enrollments: byCourse.get(c.id) ?? [] }));
}

interface DashboardExam {
  id: string;
  title: string;
  mode: ExamMode;
  status: ExamStatus;
  courseId: string | null;
  isTrial: boolean;
  tasks: { id: string; points: number }[];
}

async function loadExams(): Promise<DashboardExam[]> {
  const exams = await sql<Omit<DashboardExam, 'tasks'>[]>`
    SELECT id, title, mode, status, "courseId", "isTrial" FROM exams
    WHERE "courseId" IS NULL OR "courseId" IN (SELECT id FROM courses WHERE "archivedAt" IS NULL)
    ORDER BY "createdAt"`;
  const tasks = await sql<{ examId: string; id: string; points: number }[]>`SELECT "examId", id, points FROM tasks`;
  const byExam = groupBy(tasks, (t) => t.examId);
  return exams.map((e) => ({ ...e, tasks: (byExam.get(e.id) ?? []).map(({ id, points }) => ({ id, points })) }));
}

export async function getTeacherDashboard(): Promise<TeacherDashboardSummary> {
  const [courses, students, exams] = await Promise.all([
    loadCourses(),
    sql<{ id: string; disabled: boolean }[]>`
      SELECT id, "disabledAt" IS NOT NULL AS disabled FROM users WHERE role = 'STUDENT'`,
    loadExams(),
  ]);

  const allStudentIds = new Set(students.map((s) => s.id));
  const disabledIds = new Set(students.filter((s) => s.disabled).map((s) => s.id));
  // The students an exam is for (lib/audience.ts): a disabled account counts
  // only where it has records.
  const audienceSize = (target: Set<string>, hasRecords: (id: string) => boolean = () => false) =>
    [...target].filter((id) => !disabledIds.has(id) || hasRecords(id)).length;
  const courseStudentIds = new Map<string, Set<string>>();
  for (const c of courses) {
    // Only count STUDENT accounts in case a teacher was ever enrolled.
    courseStudentIds.set(
      c.id,
      new Set(c.enrollments.map((e) => e.userId).filter((id) => allStudentIds.has(id))),
    );
  }

  const publishedExams = exams.filter((e) => e.status === 'PUBLISHED' && e.mode === 'EXAM');
  const publishedPractices = exams.filter((e) => e.status === 'PUBLISHED' && e.mode === 'PRACTICE');
  const draftCount = exams.filter((e) => e.status === 'DRAFT').length;

  // お試し試験 are left out of the scores and submission rates.
  const gradedExams = publishedExams.filter((e) => !e.isTrial);
  const publishedExamIds = gradedExams.map((e) => e.id);
  const practiceIds = publishedPractices.map((e) => e.id);

  const [attempts, practiceWork] = await Promise.all([
    publishedExamIds.length > 0
      ? sql<{ examId: string; studentId: string; attemptNumber: number; status: AttemptStatus; score: number | null }[]>`
          SELECT "examId", "studentId", "attemptNumber", status, score FROM exam_attempts
          WHERE "examId" IN ${sql(publishedExamIds)} AND status IN ('SUBMITTED', 'GRADING')`
      : Promise.resolve([]),
    practiceIds.length > 0
      ? sql<{ examId: string; studentId: string; submissions: number; solved: number }[]>`
          SELECT t."examId", p."studentId", sum(p.submissions)::int AS submissions,
            (count(*) FILTER (WHERE p.solved))::int AS solved
          FROM (
            SELECT "taskId", "studentId", count(*) AS submissions, bool_or("overallStatus" = 'AC') AS solved
            FROM practice_submissions GROUP BY "taskId", "studentId"
          ) p JOIN tasks t ON t.id = p."taskId"
          WHERE t."examId" IN ${sql(practiceIds)}
          GROUP BY t."examId", p."studentId"`
      : Promise.resolve([]),
  ]);

  // Latest SUBMITTED attempt per (examId, studentId) and whether any GRADING exists.
  const latestSubmittedByExam = new Map<string, Map<string, { attemptNumber: number; score: number }>>();
  const gradingStudentsByExam = new Map<string, Set<string>>();
  for (const a of attempts) {
    if (a.status === 'GRADING') {
      let set = gradingStudentsByExam.get(a.examId);
      if (!set) {
        set = new Set();
        gradingStudentsByExam.set(a.examId, set);
      }
      set.add(a.studentId);
    } else if (a.status === 'SUBMITTED' && a.score !== null) {
      let map = latestSubmittedByExam.get(a.examId);
      if (!map) {
        map = new Map();
        latestSubmittedByExam.set(a.examId, map);
      }
      const prev = map.get(a.studentId);
      if (!prev || a.attemptNumber > prev.attemptNumber) {
        map.set(a.studentId, { attemptNumber: a.attemptNumber, score: a.score });
      }
    }
  }

  // Each practice set's students with a submission.
  const workByPractice = groupBy(practiceWork, (w) => w.examId);

  function buildCourseSummary(
    id: string | null,
    name: string,
    term: string | null,
    targetStudents: Set<string>,
  ): CourseDashboardSummary {
    const studentCount = audienceSize(targetStudents);

    const courseExams: CourseExamAnalytics[] = gradedExams
      .filter((e) => e.courseId === id)
      .map((e) => {
        const totalPoints = e.tasks.reduce((sum, t) => sum + t.points, 0);
        const submittedMap = latestSubmittedByExam.get(e.id);
        const gradingSet = gradingStudentsByExam.get(e.id);

        let submittedCount = 0;
        let scoreSum = 0;
        if (submittedMap) {
          for (const [studentId, entry] of submittedMap) {
            if (targetStudents.has(studentId)) {
              submittedCount += 1;
              scoreSum += entry.score;
            }
          }
        }

        let gradingCount = 0;
        if (gradingSet) {
          for (const studentId of gradingSet) {
            if (targetStudents.has(studentId)) gradingCount += 1;
          }
        }

        const avgScore = submittedCount > 0 ? Math.round((scoreSum / submittedCount) * 10) / 10 : null;
        const avgRate =
          avgScore !== null && totalPoints > 0
            ? Math.round((avgScore / totalPoints) * 1000) / 10
            : null;
        const targeted = audienceSize(targetStudents, (id) => Boolean(submittedMap?.has(id) || gradingSet?.has(id)));
        const submissionRate = targeted > 0 ? Math.round((submittedCount / targeted) * 1000) / 10 : 0;

        return {
          id: e.id,
          title: e.title,
          taskCount: e.tasks.length,
          totalPoints,
          submittedCount,
          gradingCount,
          avgScore,
          avgRate,
          submissionRate,
        };
      });

    const coursePractices: CoursePracticeAnalytics[] = publishedPractices
      .filter((e) => e.courseId === id)
      .map((e) => {
        const taskCount = e.tasks.length;
        const totalPoints = e.tasks.reduce((sum, t) => sum + t.points, 0);
        const work = (workByPractice.get(e.id) ?? []).filter((w) => targetStudents.has(w.studentId));
        const workers = new Set(work.map((w) => w.studentId));

        const activeStudentCount = work.length;
        const completedStudentCount = work.filter((w) => taskCount > 0 && w.solved >= taskCount).length;
        const totalSubmissions = work.reduce((n, w) => n + w.submissions, 0);
        const totalSolvedPairs = work.reduce((n, w) => n + w.solved, 0);

        const targeted = audienceSize(targetStudents, (id) => workers.has(id));
        const avgProgressRate =
          targeted > 0 && taskCount > 0
            ? Math.round((totalSolvedPairs / (targeted * taskCount)) * 1000) / 10
            : 0;

        return {
          id: e.id,
          title: e.title,
          taskCount,
          totalPoints,
          activeStudentCount,
          completedStudentCount,
          avgProgressRate,
          totalSubmissions,
        };
      });

    return {
      id,
      name,
      term,
      studentCount,
      exams: courseExams,
      practices: coursePractices,
    };
  }

  const courseSummaries: CourseDashboardSummary[] = courses.map((c) =>
    buildCourseSummary(c.id, c.name, c.term, courseStudentIds.get(c.id) ?? new Set()),
  );

  // Include unscoped ("共通") group if any published exam or practice has courseId === null.
  const hasUnscoped =
    publishedExams.some((e) => e.courseId === null) ||
    publishedPractices.some((e) => e.courseId === null);
  if (hasUnscoped) {
    courseSummaries.push(buildCourseSummary(null, '共通（クラス未設定）', null, allStudentIds));
  }

  return {
    overview: {
      totalCourses: courses.length,
      totalStudents: students.length - disabledIds.size,
      publishedExams: publishedExams.length,
      publishedPractices: publishedPractices.length,
      draftCount,
    },
    courses: courseSummaries,
  };
}
