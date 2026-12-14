import { prisma } from './prisma.ts';
import { HttpError, notFound } from './http.ts';

// Per-student adjustments a teacher makes from the results page.

async function requireExamAndStudent(examId: string, studentId: string) {
  const exam = await prisma.exam.findUnique({ where: { id: examId } });
  const student = await prisma.user.findUnique({ where: { id: studentId } });
  if (!exam || !student || student.role !== 'STUDENT') {
    throw notFound('試験または生徒が見つかりません。');
  }
  return exam;
}

// "もう1回受けさせる": extra attempts added to the exam's maxAttempts for this
// student only — unlike 差し戻し, their history stays. 0 removes the grant.
// Rejected for an unlimited-attempts exam, where it would mean nothing.
export async function setExtraAttempts(examId: string, studentId: string, extraAttempts: number) {
  const exam = await requireExamAndStudent(examId, studentId);
  if (exam.maxAttempts === null && extraAttempts > 0) {
    throw new HttpError(400, 'この試験は受験回数が無制限のため、追加は不要です。');
  }
  if (extraAttempts === 0) {
    await prisma.examAttemptGrant
      .delete({ where: { examId_studentId: { examId, studentId } } })
      .catch(() => null);
  } else {
    await prisma.examAttemptGrant.upsert({
      where: { examId_studentId: { examId, studentId } },
      create: { examId, studentId, extraAttempts },
      update: { extraAttempts },
    });
  }
}

// Time accommodation: extra minutes added to the student's time limit and
// personal closesAt. 0 removes it.
export async function setTimeExtension(examId: string, studentId: string, extraMinutes: number) {
  await requireExamAndStudent(examId, studentId);
  if (extraMinutes === 0) {
    await prisma.examTimeExtension
      .delete({ where: { examId_studentId: { examId, studentId } } })
      .catch(() => null);
  } else {
    await prisma.examTimeExtension.upsert({
      where: { examId_studentId: { examId, studentId } },
      create: { examId, studentId, extraMinutes },
      update: { extraMinutes },
    });
  }
}

// "差し戻し": wipes a student's attempts at this exam back to never-took-it —
// every Submission plus the ExamAttempt rows (drafts cascade), so the
// countdown restarts from scratch next time. Irreversible: the one sanctioned
// break of submission immutability besides regrade.
export async function resetStudentResults(examId: string, studentId: string) {
  const exam = await prisma.exam.findUnique({ where: { id: examId } });
  if (!exam) throw notFound('試験が見つかりません。');
  const student = await prisma.user.findUnique({ where: { id: studentId } });
  if (!student || student.role !== 'STUDENT') throw notFound('生徒が見つかりません。');

  await prisma.$transaction([
    prisma.submission.deleteMany({ where: { examId, studentId } }),
    prisma.examAttempt.deleteMany({ where: { examId, studentId } }),
  ]);
}
