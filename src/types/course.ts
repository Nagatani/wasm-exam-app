export type {
  AssistantView,
  AssistedCourse,
  CourseGradeCell,
  CourseGradeItem,
  CourseGradeRow,
  CourseGrades,
  CourseStudentItem,
  CourseStudentRecord,
} from '../../shared/apiTypes';

export interface CourseSummary {
  id: string;
  name: string;
  term: string | null;
  createdAt: string;
  enrollmentCount: number;
  examCount: number;
  // Finished: out of the lists and figures, and hidden from its students.
  archivedAt: string | null;
}

export interface CourseStudent {
  userId: string;
  studentNumber: string;
  displayName: string;
  enrolledAt: string;
  // Present only until the student changes their password.
  initialPassword: string | null;
  mustChangePassword: boolean;
  // Can't sign in since then (管理者メニュー → アカウント対応).
  disabledAt: string | null;
}

// An existing account whose 氏名 isn't the roster's.
export interface NameDifference {
  studentNumber: string;
  current: string;
  roster: string;
}

export interface BulkCreateResult {
  created: { studentNumber: string; displayName: string; initialPassword: string }[];
  skipped: string[];
  enrolled: number;
  nameDiffers: NameDifference[];
  // Existing accounts that can't sign in.
  disabled: string[];
}

export interface CourseDetail {
  id: string;
  name: string;
  term: string | null;
  createdAt: string;
  archivedAt: string | null;
  // The students' 自分のコードを保存 has the statements, too.
  statementsInExport: boolean;
  students: CourseStudent[];
  // TA: may see the course's progress (server/src/lib/assistants.ts).
  assistants: { id: string; studentNumber: string; displayName: string }[];
  exams: { id: string; title: string; status: 'DRAFT' | 'PUBLISHED'; mode: 'EXAM' | 'PRACTICE'; hasRecords: boolean }[];
}

export interface EnrollResult {
  added: number;
  alreadyEnrolled: string[];
  notFound: string[];
  disabled: string[];
}
