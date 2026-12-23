import type { Db } from './db.ts';
import type { User } from './dbTypes.ts';

// The students an exam or practice set is for, by student number: its
// course's enrolled STUDENT accounts (a teacher enrolled, or promoted, isn't
// graded), or every student when it has no course.
export function audienceStudents(db: Db, courseId: string | null): Promise<User[]> {
  return courseId
    ? db<User[]>`
        SELECT u.* FROM enrollments e JOIN users u ON u.id = e."userId"
        WHERE e."courseId" = ${courseId} AND u.role = 'STUDENT'
        ORDER BY u."studentNumber"`
    : db<User[]>`SELECT * FROM users WHERE role = 'STUDENT' ORDER BY "studentNumber"`;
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
  const audience = (await audienceStudents(db, exam.courseId)).map((u) => ({ ...listed(u), enrolled: true }));
  if (exam.courseId === null) return audience;
  const former = await db<User[]>`
    SELECT u.* FROM users u
    WHERE u.role = 'STUDENT'
      AND NOT EXISTS (
        SELECT 1 FROM enrollments e WHERE e."courseId" = ${exam.courseId} AND e."userId" = u.id)
      AND (
        EXISTS (SELECT 1 FROM exam_attempts a WHERE a."examId" = ${exam.id} AND a."studentId" = u.id)
        OR EXISTS (
          SELECT 1 FROM practice_submissions p JOIN tasks t ON t.id = p."taskId"
          WHERE t."examId" = ${exam.id} AND p."studentId" = u.id))
    ORDER BY u."studentNumber"`;
  return [...audience, ...former.map((u) => ({ ...listed(u), enrolled: false }))];
}

function listed(u: User) {
  return { id: u.id, studentNumber: u.studentNumber, displayName: u.displayName };
}
