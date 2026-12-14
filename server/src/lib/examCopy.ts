import type { Course, Exam } from '@prisma/client';
import { prisma } from './prisma.ts';
import { HttpError, notFound } from './http.ts';
import type { PortableExam } from './taskPortable.ts';

// Creating exams from other content: a portable `wasm-exam/v1` document
// (JSON import, 作問サポート samples) or an existing exam (duplicate).

// The teacher's exam-list row (GET /api/exams and the create-like responses).
export function examSummary(
  exam: Exam & { _count: { tasks: number }; course?: Pick<Course, 'name'> | null },
) {
  return {
    id: exam.id,
    title: exam.title,
    description: exam.description,
    timeLimitMinutes: exam.timeLimitMinutes,
    mode: exam.mode,
    status: exam.status,
    createdAt: exam.createdAt,
    updatedAt: exam.updatedAt,
    taskCount: exam._count.tasks,
    courseId: exam.courseId,
    courseName: exam.course?.name ?? null,
  };
}

// Creates an exam from a validated `wasm-exam/v1` document — shared by the
// JSON import and the 作問サポート sample sets. Always DRAFT, with private
// tasks, no schedule and no course.
export async function createExamFromPortable(data: PortableExam, userId: string) {
  const { exam: meta, tasks } = data;
  const created = await prisma.exam.create({
    data: {
      title: meta.title,
      description: meta.description,
      mode: meta.mode,
      timeLimitMinutes: meta.mode === 'PRACTICE' ? null : meta.timeLimitMinutes,
      maxAttempts: meta.mode === 'PRACTICE' ? null : meta.maxAttempts,
      defaultLanguage: meta.defaultLanguage,
      opensAt: null,
      closesAt: null,
      courseId: null,
      status: 'DRAFT',
      createdById: userId,
      tasks: {
        create: tasks.map((t, i) => ({
          order: i,
          title: t.title,
          statementMarkdown: t.statementMarkdown,
          language: t.language,
          starterCode: t.starterCode,
          points: t.points,
          comparisonMode: t.comparisonMode,
          floatTolerance: t.floatTolerance,
          allowPartialCredit: t.allowPartialCredit,
          tags: t.tags,
          isPublic: false,
          aiHintEnabled: t.aiHintEnabled,
          aiHintMaxStage: t.aiHintMaxStage,
          testCases: { create: t.testCases },
          solutions: { create: t.solutions },
        })),
      },
    },
    include: { _count: { select: { tasks: true } } },
  });
  return examSummary(created);
}


// Duplicate an entire exam: metadata + every task (statement, test cases,
// reference solutions, tags — the fields POST /api/tasks/:taskId/duplicate
// copies). Always DRAFT (never silently publish a copy) with no
// opensAt/closesAt (a copy needs its own schedule); courseId and maxAttempts
// are kept, as neither has any visibility effect on a DRAFT exam.
// `asPractice`: copy a timed exam as an untimed practice set (演習として複製),
// e.g. to reopen a past exam for review. Only EXAM → PRACTICE: the other
// direction would need a time limit chosen.
export async function duplicateExam(examId: string, userId: string, asPractice: boolean) {
  const src = await prisma.exam.findUnique({
    where: { id: examId },
    include: {
      tasks: {
        orderBy: { order: 'asc' },
        include: { testCases: { orderBy: { order: 'asc' } }, solutions: true },
      },
    },
  });
  if (!src) throw notFound('試験が見つかりません。');
  if (asPractice && src.mode !== 'EXAM') {
    throw new HttpError(400, '演習として複製できるのは試験モードの試験だけです。');
  }

  const created = await prisma.exam.create({
    data: {
      title: asPractice ? `${src.title}（演習）` : `${src.title}（コピー）`,
      description: src.description,
      // Practice has no time limit or attempt cap.
      timeLimitMinutes: asPractice ? null : src.timeLimitMinutes,
      mode: asPractice ? 'PRACTICE' : src.mode,
      maxAttempts: asPractice ? null : src.maxAttempts,
      courseId: src.courseId,
      defaultLanguage: src.defaultLanguage,
      status: 'DRAFT',
      createdById: userId,
      tasks: {
        create: src.tasks.map((t) => ({
          order: t.order,
          title: t.title,
          statementMarkdown: t.statementMarkdown,
          language: t.language,
          starterCode: t.starterCode,
          points: t.points,
          comparisonMode: t.comparisonMode,
          floatTolerance: t.floatTolerance,
          allowPartialCredit: t.allowPartialCredit,
          tags: t.tags,
          aiHintEnabled: t.aiHintEnabled,
          aiHintMaxStage: t.aiHintMaxStage,
          testCases: {
            create: t.testCases.map((tc) => ({
              input: tc.input,
              expectedOutput: tc.expectedOutput,
              isSample: tc.isSample,
              order: tc.order,
              timeLimitMs: tc.timeLimitMs,
              memoryLimitMb: tc.memoryLimitMb,
            })),
          },
          solutions: {
            create: t.solutions.map((s) => ({ language: s.language, code: s.code })),
          },
        })),
      },
    },
    include: { _count: { select: { tasks: true } }, course: { select: { id: true, name: true } } },
  });
  return examSummary(created);
}
