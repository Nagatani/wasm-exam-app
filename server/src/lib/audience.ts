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
