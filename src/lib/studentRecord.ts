// The student's record, shared by the dashboard (the summary) and the
// 成績・受験記録 page (the summary, the charts and every attempt). Pure, so
// it's unit-tested.

import type { StudentExamSummary } from '../types/student';
import type { PracticeExamSummary } from '../types/practice';
import { sortExamsForTrend } from './examSchedule.ts';

type ExamRow = Pick<
  StudentExamSummary,
  'isTrial' | 'attemptsUsed' | 'hasInProgress' | 'grading' | 'latestScore' | 'totalPoints'
>;
type PracticeRow = Pick<PracticeExamSummary, 'taskCount' | 'solvedTaskCount' | 'submissionCount'>;

const percent1 = (value: number) => Math.round(value * 10) / 10;

export function studentKpi(exams: ExamRow[], practiceExams: PracticeRow[]) {
  // お試し試験 don't count toward the record.
  const graded = exams.filter((e) => !e.isTrial);
  const scored = graded.filter((e) => e.latestScore !== null && e.totalPoints > 0 && !e.hasInProgress && !e.grading);
  const totalPracticeTasks = practiceExams.reduce((sum, p) => sum + p.taskCount, 0);
  const solvedPracticeTasks = practiceExams.reduce((sum, p) => sum + p.solvedTaskCount, 0);
  return {
    submittedExamCount: graded.filter((e) => e.attemptsUsed > 0).length,
    gradedExamCount: graded.length,
    inProgressCount: exams.filter((e) => e.hasInProgress).length,
    gradingCount: exams.filter((e) => e.grading).length,
    avgExamRate:
      scored.length > 0
        ? percent1(scored.reduce((sum, e) => sum + (e.latestScore! / e.totalPoints) * 100, 0) / scored.length)
        : null,
    scoredExamCount: scored.length,
    totalPracticeTasks,
    solvedPracticeTasks,
    practiceRate: totalPracticeTasks > 0 ? percent1((solvedPracticeTasks / totalPracticeTasks) * 100) : 0,
    totalPracticeSubmissions: practiceExams.reduce((sum, p) => sum + p.submissionCount, 0),
    activePracticeSets: practiceExams.filter((p) => p.submissionCount > 0).length,
    practiceSetCount: practiceExams.length,
  };
}

export type StudentKpi = ReturnType<typeof studentKpi>;

export interface StudentCourseGroup {
  id: string | null;
  name: string;
  exams: StudentExamSummary[];
  practices: PracticeExamSummary[];
}

const UNSCOPED_COURSE_KEY = '__unscoped__';
export function courseKey(id: string | null): string {
  return id ?? UNSCOPED_COURSE_KEY;
}

// Exams (お試し left out, in the score trend's order) and practice sets by
// course, courses by name, the course-less group last.
export function groupByCourse(exams: StudentExamSummary[], practiceExams: PracticeExamSummary[]): StudentCourseGroup[] {
  const map = new Map<string, StudentCourseGroup>();
  const ensure = (courseId: string | null, courseName: string | null) => {
    const k = courseKey(courseId);
    let g = map.get(k);
    if (!g) {
      g = { id: courseId, name: courseName ?? '共通（クラス未設定）', exams: [], practices: [] };
      map.set(k, g);
    }
    return g;
  };
  for (const ex of sortExamsForTrend(exams.filter((e) => !e.isTrial))) ensure(ex.courseId, ex.courseName).exams.push(ex);
  for (const p of practiceExams) ensure(p.courseId, p.courseName).practices.push(p);
  return [...map.values()].sort((a, b) => {
    if (a.id === null && b.id !== null) return 1;
    if (a.id !== null && b.id === null) return -1;
    return a.name.localeCompare(b.name, 'ja');
  });
}

// The dashboard's exams: the ones that need doing (answering, startable,
// upcoming, or being graded). The 試験 page lists every exam.
export function needsAttention(exam: Pick<StudentExamSummary, 'hasInProgress' | 'canStart' | 'notYetOpen' | 'grading'>): boolean {
  return exam.hasInProgress || exam.canStart || exam.notYetOpen || exam.grading;
}

export interface AttemptHistoryRow {
  examId: string;
  examTitle: string;
  courseName: string | null;
  isTrial: boolean;
  attemptNumber: number;
  submittedAt: string | null;
  grading: boolean;
  score: number | null;
  // The teacher hasn't returned the scores yet.
  held: boolean;
  totalPoints: number;
  // The latest finished attempt of its exam: the one 結果を見る shows.
  latest: boolean;
}

// 受験の記録: every finished attempt of every exam, newest submission first.
export function attemptHistory(
  exams: Pick<StudentExamSummary, 'id' | 'title' | 'courseName' | 'isTrial' | 'totalPoints' | 'attempts' | 'scoresHeld'>[],
): AttemptHistoryRow[] {
  const rows: AttemptHistoryRow[] = [];
  for (const exam of exams) {
    const lastNumber = Math.max(0, ...exam.attempts.map((a) => a.attemptNumber));
    for (const a of exam.attempts) {
      rows.push({
        examId: exam.id,
        examTitle: exam.title,
        courseName: exam.courseName,
        isTrial: exam.isTrial,
        attemptNumber: a.attemptNumber,
        submittedAt: a.submittedAt,
        grading: a.grading,
        score: a.score,
        held: exam.scoresHeld,
        totalPoints: exam.totalPoints,
        latest: a.attemptNumber === lastNumber,
      });
    }
  }
  const time = (r: AttemptHistoryRow) => (r.submittedAt ? Date.parse(r.submittedAt) : 0);
  return rows.sort((a, b) => time(b) - time(a) || b.attemptNumber - a.attemptNumber);
}
