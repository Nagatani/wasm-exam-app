import type { Language } from './exam';
import type { JudgeVerdict, OverallStatus, StudentTestCase } from './student';

// Practice mode (Exam.mode === 'PRACTICE'): untimed, unlimited-retry learning
// support — no attempt/draft concept, so these mirror only the attempt-free
// subset of src/types/student.ts. JudgeVerdict/PerTestCaseResult are reused
// as-is (the judge output shape doesn't depend on exam vs. practice).

export interface PracticeExamSummary {
  id: string;
  title: string;
  description: string | null;
  courseId: string | null;
  courseName: string | null;
  defaultLanguage: Language;
  taskCount: number;
  totalPoints: number;
  languages: Language[];
  solvedTaskCount: number;
  attemptedTaskCount: number;
  submissionCount: number;
  lastSubmittedAt: string | null;
  // Published in the last few days and never submitted to (新着).
  isNew: boolean;
  // 目安の期限: submits stay open after it.
  dueAt: string | null;
  // When a teacher last commented on one of the student's submissions.
  commentedAt: string | null;
}

export type PracticeTaskProgress = 'solved' | 'attempted' | 'none';

export interface PracticeTaskSummary {
  id: string;
  order: number;
  title: string;
  points: number;
  language: Language;
  // The viewing student's own progress: solved = any AC submission,
  // attempted = submitted but never AC.
  progress: PracticeTaskProgress;
  // Teachers' comments on the student's submissions.
  commentCount: number;
}

export interface PracticeExamDetail {
  id: string;
  title: string;
  description: string | null;
  dueAt: string | null;
  commentedAt: string | null;
  tasks: PracticeTaskSummary[];
  totalPoints: number;
}

export interface PracticeTask {
  id: string;
  examId: string;
  order: number;
  title: string;
  statementMarkdown: string;
  language: Language;
  starterCode: string | null;
  points: number;
  // Teacher opt-in for the staged AI hint panel (src/components/HintPanel.tsx).
  aiHintEnabled: boolean;
  // How many of the 3 fixed hint stages (1-3) are exposed when enabled.
  aiHintMaxStage: number;
  // 入力補完 in the editor (the practice set's setting).
  editorCompletion: boolean;
  // A teacher's explanation can be read once it is solved.
  hasExplanation: boolean;
  testCases: StudentTestCase[];
}

export interface PracticeExplanationContent {
  explanationMarkdown: string;
  solution: { language: Language; code: string } | null;
}

export interface PracticeComment {
  submissionId: string;
  submittedAt: string;
  comment: string;
}

export interface PracticeSubmissionSummary {
  id: string;
  language: Language;
  code: string;
  overallStatus: OverallStatus;
  score: number;
  submittedAt: string;
  // The verdict when submitted, if a teacher's regrade changed it.
  beforeRegrade: { status: OverallStatus; score: number } | null;
}

export interface PracticeSubmitResult {
  verdict: JudgeVerdict;
  compileStderr?: string;
  // Java (run on the judge): stderr of each test case that didn't finish normally.
  runtimeStderr?: Record<string, string>;
  submittedAt: string;
}

// GET /api/student/practice/review — a task submitted but never AC.
export interface PracticeReviewTask {
  taskId: string;
  taskTitle: string;
  taskOrder: number;
  examId: string;
  examTitle: string;
  submissionCount: number;
  lastSubmittedAt: string;
  lastStatus: OverallStatus;
}

export interface PracticeNote {
  note: string;
  updatedAt: string | null;
}
