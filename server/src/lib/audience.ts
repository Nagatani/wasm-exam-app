import type { Db } from './db.ts';
import type { User } from './dbTypes.ts';

// The students an exam or practice set is for, by student number: its
// course's enrolled STUDENT accounts (a teacher enrolled, or promoted, isn't
// graded), or every student when it has no course. A disabled account counts
// only where it has records: someone who left doesn't fill the list of a new
// exam, and disabling them doesn't change the figures of an old one.
export function audienceStudents(db: Db, exam: { id: string; courseId: string | null }): Promise<User[]> {
  return db<User[]>`
    SELECT u.* FROM users u
    WHERE u.role = 'STUDENT'
      AND (${exam.courseId}::text IS NULL OR EXISTS (
        SELECT 1 FROM enrollments e WHERE e."courseId" = ${exam.courseId} AND e."userId" = u.id))
      AND (u."disabledAt" IS NULL OR ${hasRecords(db, exam.id)})
    ORDER BY u."studentNumber"`;
}

// `u` has taken the exam or submitted to the practice set.
function hasRecords(db: Db, examId: string) {
  return db`(
    EXISTS (SELECT 1 FROM exam_attempts a WHERE a."examId" = ${examId} AND a."studentId" = u.id)
    OR EXISTS (
      SELECT 1 FROM practice_submissions p JOIN tasks t ON t.id = p."taskId"
      WHERE t."examId" = ${examId} AND p."studentId" = u.id))`;
}

/** An audience member as the teacher's tables list them. */
export type ListedStudent = Pick<User, 'id' | 'studentNumber' | 'displayName'> & {
  // false = no longer in the exam's course (履修外), listed for their records.
  enrolled: boolean;
};

// The audience plus the students who were taken off the course but have
// records on the exam or practice set: what they handed in must stay
// reachable. The tables mark them, and leave them out of the averages.
export async function listedStudents(
  db: Db,
  exam: { id: string; courseId: string | null },
): Promise<ListedStudent[]> {
  const audience = (await audienceStudents(db, exam)).map((u) => ({ ...listed(u), enrolled: true }));
  if (exam.courseId === null) return audience;
  const former = await db<User[]>`
    SELECT u.* FROM users u
    WHERE u.role = 'STUDENT'
      AND NOT EXISTS (
        SELECT 1 FROM enrollments e WHERE e."courseId" = ${exam.courseId} AND e."userId" = u.id)
      AND ${hasRecords(db, exam.id)}
    ORDER BY u."studentNumber"`;
  return [...audience, ...former.map((u) => ({ ...listed(u), enrolled: false }))];
}

function listed(u: User) {
  return { id: u.id, studentNumber: u.studentNumber, displayName: u.displayName };
}
