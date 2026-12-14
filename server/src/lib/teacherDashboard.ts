import { prisma } from './prisma.ts';

// Teacher dashboard overview: aggregates per-course exam scores/submission rates
// and practice completion progress in a fixed number of queries (no N+1).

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

export async function getTeacherDashboard(): Promise<TeacherDashboardSummary> {
  const [courses, students, exams] = await Promise.all([
    prisma.course.findMany({
      orderBy: [{ term: 'desc' }, { name: 'asc' }],
      include: {
        enrollments: { select: { userId: true } },
      },
    }),
    prisma.user.findMany({
      where: { role: 'STUDENT' },
      select: { id: true },
    }),
    prisma.exam.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        title: true,
        mode: true,
        status: true,
        courseId: true,
        tasks: { select: { id: true, points: true } },
      },
    }),
  ]);

  const allStudentIds = new Set(students.map((s) => s.id));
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

  const publishedExamIds = publishedExams.map((e) => e.id);
  const practiceTaskIds = publishedPractices.flatMap((e) => e.tasks.map((t) => t.id));

  const [attempts, practiceSubmissions] = await Promise.all([
    publishedExamIds.length > 0
      ? prisma.examAttempt.findMany({
          where: {
            examId: { in: publishedExamIds },
            status: { in: ['SUBMITTED', 'GRADING'] },
          },
          select: {
            examId: true,
            studentId: true,
            attemptNumber: true,
            status: true,
            score: true,
          },
        })
      : Promise.resolve([]),
    practiceTaskIds.length > 0
      ? prisma.practiceSubmission.findMany({
          where: { taskId: { in: practiceTaskIds } },
          select: {
            taskId: true,
            studentId: true,
            overallStatus: true,
          },
        })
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

  // Practice aggregation: taskId -> examId mapping
  const taskToPracticeExam = new Map<string, string>();
  for (const p of publishedPractices) {
    for (const t of p.tasks) {
      taskToPracticeExam.set(t.id, p.id);
    }
  }

  // Per practice exam: studentId -> set of AC taskIds, plus submission counts per student
  const practiceSolvedByExam = new Map<string, Map<string, Set<string>>>();
  const practiceSubCountByExam = new Map<string, Map<string, number>>();
  for (const s of practiceSubmissions) {
    const examId = taskToPracticeExam.get(s.taskId);
    if (!examId) continue;

    let countMap = practiceSubCountByExam.get(examId);
    if (!countMap) {
      countMap = new Map();
      practiceSubCountByExam.set(examId, countMap);
    }
    countMap.set(s.studentId, (countMap.get(s.studentId) ?? 0) + 1);

    if (s.overallStatus === 'AC') {
      let solvedMap = practiceSolvedByExam.get(examId);
      if (!solvedMap) {
        solvedMap = new Map();
        practiceSolvedByExam.set(examId, solvedMap);
      }
      let taskSet = solvedMap.get(s.studentId);
      if (!taskSet) {
        taskSet = new Set();
        solvedMap.set(s.studentId, taskSet);
      }
      taskSet.add(s.taskId);
    }
  }

  function buildCourseSummary(
    id: string | null,
    name: string,
    term: string | null,
    targetStudents: Set<string>,
  ): CourseDashboardSummary {
    const studentCount = targetStudents.size;

    const courseExams: CourseExamAnalytics[] = publishedExams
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
        const submissionRate =
          studentCount > 0 ? Math.round((submittedCount / studentCount) * 1000) / 10 : 0;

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
        const countMap = practiceSubCountByExam.get(e.id);
        const solvedMap = practiceSolvedByExam.get(e.id);

        let activeStudentCount = 0;
        let completedStudentCount = 0;
        let totalSubmissions = 0;
        let totalSolvedPairs = 0;

        if (countMap) {
          for (const [studentId, cnt] of countMap) {
            if (targetStudents.has(studentId)) {
              activeStudentCount += 1;
              totalSubmissions += cnt;
            }
          }
        }

        if (solvedMap && taskCount > 0) {
          for (const [studentId, solvedTasks] of solvedMap) {
            if (targetStudents.has(studentId)) {
              totalSolvedPairs += solvedTasks.size;
              if (solvedTasks.size >= taskCount) {
                completedStudentCount += 1;
              }
            }
          }
        }

        const avgProgressRate =
          studentCount > 0 && taskCount > 0
            ? Math.round((totalSolvedPairs / (studentCount * taskCount)) * 1000) / 10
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
      totalStudents: students.length,
      publishedExams: publishedExams.length,
      publishedPractices: publishedPractices.length,
      draftCount,
    },
    courses: courseSummaries,
  };
}
