import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Routes, Route } from './lib/router';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { LoginPage } from './pages/LoginPage';
import { SignupPage } from './pages/SignupPage';
import { RoleHome } from './pages/RoleHome';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { PageSkeleton } from './components/Skeleton';
import { CrashPage } from './components/CrashNotice';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useLocation } from './lib/routerContext';
import { EditConflictDialog } from './components/EditConflictDialog';
import { LeaveConfirmDialog } from './components/LeaveConfirmDialog';

// Route-level code splitting: only the login/signup/password pages and the
// role dispatcher ship in the entry chunk; every other page (and what it
// pulls in — Markdown rendering, the runners, the teacher editors) is fetched
// when first visited. Keeps the first load light for a whole class logging in
// at once, and keeps teacher-only code out of students' downloads.
const StudentDashboard = lazy(() => import('./pages/StudentDashboard').then((m) => ({ default: m.StudentDashboard })));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })));
const HelpPage = lazy(() => import('./pages/HelpPage').then((m) => ({ default: m.HelpPage })));
const TeacherDashboard = lazy(() => import('./pages/TeacherDashboard').then((m) => ({ default: m.TeacherDashboard })));
const ExamDetailPage = lazy(() => import('./pages/ExamDetailPage').then((m) => ({ default: m.ExamDetailPage })));
const TaskEditorPage = lazy(() => import('./pages/TaskEditorPage').then((m) => ({ default: m.TaskEditorPage })));
const ExamPrintPage = lazy(() => import('./pages/ExamPrintPage').then((m) => ({ default: m.ExamPrintPage })));
const TaskPreviewPage = lazy(() => import('./pages/TaskPreviewPage').then((m) => ({ default: m.TaskPreviewPage })));
const SandboxPage = lazy(() => import('./pages/SandboxPage').then((m) => ({ default: m.SandboxPage })));
const AiEvalPage = lazy(() => import('./pages/AiEvalPage').then((m) => ({ default: m.AiEvalPage })));
const StudentTaskPage = lazy(() => import('./pages/StudentTaskPage').then((m) => ({ default: m.StudentTaskPage })));
const StudentExamFinishedPage = lazy(() => import('./pages/StudentExamFinishedPage').then((m) => ({ default: m.StudentExamFinishedPage })));
const StudentResultTaskPage = lazy(() => import('./pages/StudentResultTaskPage').then((m) => ({ default: m.StudentResultTaskPage })));
const PracticeSetPage = lazy(() => import('./pages/PracticeSetPage').then((m) => ({ default: m.PracticeSetPage })));
const PracticeTaskPage = lazy(() => import('./pages/PracticeTaskPage').then((m) => ({ default: m.PracticeTaskPage })));
const ExamResultsPage = lazy(() => import('./pages/ExamResultsPage').then((m) => ({ default: m.ExamResultsPage })));
const SubmissionReviewPage = lazy(() =>
  import('./pages/SubmissionReviewPage').then((m) => ({ default: m.SubmissionReviewPage })),
);
const StudentExamsPage = lazy(() => import('./pages/StudentExamsPage').then((m) => ({ default: m.StudentExamsPage })));
const StudentPracticePage = lazy(() =>
  import('./pages/StudentPracticePage').then((m) => ({ default: m.StudentPracticePage })),
);
const ExamExportPage = lazy(() => import('./pages/ExamExportPage').then((m) => ({ default: m.ExamExportPage })));
const ExamImportPage = lazy(() => import('./pages/ExamImportPage').then((m) => ({ default: m.ExamImportPage })));
const TeacherExamsPage = lazy(() => import('./pages/TeacherExamsPage').then((m) => ({ default: m.TeacherExamsPage })));
const TeacherClassStatusPage = lazy(() => import('./pages/TeacherClassStatusPage').then((m) => ({ default: m.TeacherClassStatusPage })));
const StudentRecordsPage = lazy(() => import('./pages/StudentRecordsPage').then((m) => ({ default: m.StudentRecordsPage })));
const AssistPage = lazy(() => import('./pages/AssistPage').then((m) => ({ default: m.AssistPage })));
const AssistExamPage = lazy(() => import('./pages/AssistPage').then((m) => ({ default: m.AssistExamPage })));
const StudentAnnouncementsPage = lazy(() =>
  import('./pages/StudentAnnouncementsPage').then((m) => ({ default: m.StudentAnnouncementsPage })),
);
const PlaygroundPage = lazy(() => import('./pages/PlaygroundPage').then((m) => ({ default: m.PlaygroundPage })));
const AnnouncementsPage = lazy(() => import('./pages/AnnouncementsPage').then((m) => ({ default: m.AnnouncementsPage })));
const CourseGradesPage = lazy(() => import('./pages/CourseGradesPage').then((m) => ({ default: m.CourseGradesPage })));
const CourseStudentPage = lazy(() => import('./pages/CourseStudentPage').then((m) => ({ default: m.CourseStudentPage })));
const CoursesPage = lazy(() => import('./pages/CoursesPage').then((m) => ({ default: m.CoursesPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const PracticeStatsPage = lazy(() => import('./pages/PracticeStatsPage').then((m) => ({ default: m.PracticeStatsPage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const ForgotPasswordPage = lazy(() =>
  import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })),
);

function MainLandmark({ children }: { children: ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1} className="outline-none">
      {children}
    </main>
  );
}

// A page that fails to render leaves a way out instead of a white screen;
// opening another page starts afresh.
function PageErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary resetKey={pathname} fallback={<CrashPage />}>
      {children}
    </ErrorBoundary>
  );
}

function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <LeaveConfirmDialog />
          <EditConflictDialog />
          <PageErrorBoundary>
          <Suspense fallback={<PageSkeleton />}>
          <Routes>
          <Route
            path="/login"
            title="ログイン"
            element={
              <MainLandmark>
                <LoginPage />
              </MainLandmark>
            }
          />
          <Route
            path="/signup"
            title="新規登録"
            element={
              <MainLandmark>
                <SignupPage />
              </MainLandmark>
            }
          />
          <Route
            path="/forgot-password"
            title="パスワードの再設定"
            element={
              <MainLandmark>
                <ForgotPasswordPage />
              </MainLandmark>
            }
          />
          <Route
            path="/change-password"
            title="パスワードの変更"
            element={
              <ProtectedRoute allowPasswordChangePending>
                <MainLandmark>
                  <ChangePasswordPage />
                </MainLandmark>
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings"
            title="設定"
            element={
              <ProtectedRoute>
                <SettingsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings/:section"
            title="設定"
            element={
              <ProtectedRoute>
                <SettingsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/"
            title="ホーム"
            element={
              <ProtectedRoute>
                <MainLandmark>
                  <RoleHome />
                </MainLandmark>
              </ProtectedRoute>
            }
          />
          <Route
            path="/student"
            title="生徒ダッシュボード"
            element={
              <ProtectedRoute role="STUDENT">
                <StudentDashboard />
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/exams/:examId/tasks/:taskId"
            title="試験問題"
            element={
              <ProtectedRoute role="STUDENT">
                <StudentTaskPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/exams/:examId/finished"
            title="試験結果・提出確認"
            element={
              <ProtectedRoute role="STUDENT">
                <MainLandmark>
                  <StudentExamFinishedPage />
                </MainLandmark>
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/exams/:examId/result/tasks/:taskId"
            title="試験結果の詳細"
            element={
              <ProtectedRoute role="STUDENT">
                <StudentResultTaskPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/practice/exams/:examId"
            title="演習セット"
            element={
              <ProtectedRoute role="STUDENT">
                <PracticeSetPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/practice/exams/:examId/tasks/:taskId"
            title="演習問題"
            element={
              <ProtectedRoute role="STUDENT">
                <PracticeTaskPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher"
            title="教員ダッシュボード"
            element={
              <ProtectedRoute role="TEACHER">
                <TeacherDashboard />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/exams"
            title="試験・演習"
            element={
              <ProtectedRoute role="TEACHER">
                <TeacherExamsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/exams/export"
            title="エクスポート"
            element={
              <ProtectedRoute role="TEACHER">
                <ExamExportPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/exams/import"
            title="JSONからインポート"
            element={
              <ProtectedRoute role="TEACHER">
                <ExamImportPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/class-status"
            title="クラスの状況"
            element={
              <ProtectedRoute role="TEACHER">
                <TeacherClassStatusPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/exams/:examId"
            title="試験詳細"
            element={
              <ProtectedRoute role="TEACHER">
                <ExamDetailPage key="tasks" section="tasks" />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/exams/:examId/settings"
            title="試験の設定"
            element={
              <ProtectedRoute role="TEACHER">
                <ExamDetailPage key="settings" section="settings" />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/exams/:examId/tasks/:taskId"
            title="問題編集"
            element={
              <ProtectedRoute role="TEACHER">
                <TaskEditorPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/tasks/:taskId/preview"
            title="生徒画面プレビュー"
            element={
              <ProtectedRoute role="TEACHER">
                <TaskPreviewPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/exams/:examId/results"
            title="成績一覧"
            element={
              <ProtectedRoute role="TEACHER">
                <ExamResultsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/exams/:examId/results/review"
            title="提出の確認"
            element={
              <ProtectedRoute role="TEACHER">
                <SubmissionReviewPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/exams/:examId/print"
            title="印刷用"
            element={
              <ProtectedRoute role="TEACHER">
                <ExamPrintPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/exams/:examId/practice-stats"
            title="演習の状況"
            element={
              <ProtectedRoute role="TEACHER">
                <PracticeStatsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/exams"
            title="試験"
            element={
              <ProtectedRoute role="STUDENT">
                <StudentExamsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/practice"
            title="演習"
            element={
              <ProtectedRoute role="STUDENT">
                <StudentPracticePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/records"
            title="成績・受験記録"
            element={
              <ProtectedRoute role="STUDENT">
                <StudentRecordsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/assist"
            title="担当クラス（TA）"
            element={
              <ProtectedRoute role="STUDENT">
                <AssistPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/assist/exams/:examId"
            title="取り組みの状況"
            element={
              <ProtectedRoute role="STUDENT">
                <AssistExamPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/announcements"
            title="お知らせ"
            element={
              <ProtectedRoute role="STUDENT">
                <StudentAnnouncementsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/playground"
            title="自由に試す"
            element={
              <ProtectedRoute>
                <PlaygroundPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/announcements"
            title="お知らせ"
            element={
              <ProtectedRoute role="TEACHER">
                <AnnouncementsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/courses"
            title="クラス管理"
            element={
              <ProtectedRoute role="TEACHER">
                <CoursesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/courses/:courseId"
            title="クラス管理"
            element={
              <ProtectedRoute role="TEACHER">
                <CoursesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/courses/:courseId/grades"
            title="成績一覧"
            element={
              <ProtectedRoute role="TEACHER">
                <CourseGradesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/courses/:courseId/students/:studentId"
            title="生徒の記録"
            element={
              <ProtectedRoute role="TEACHER">
                <CourseStudentPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/help"
            title="ヘルプ"
            element={
              <ProtectedRoute role="TEACHER">
                <HelpPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/help/:doc"
            title="ヘルプ"
            element={
              <ProtectedRoute role="TEACHER">
                <HelpPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/admin"
            title="管理者メニュー"
            element={
              <ProtectedRoute role="TEACHER">
                <AdminPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/admin/:section"
            title="管理者メニュー"
            element={
              <ProtectedRoute role="TEACHER">
                <AdminPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/ai-eval"
            title="AI機能の実機計測"
            element={
              <ProtectedRoute role="TEACHER">
                <AiEvalPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/teacher/sandbox"
            title="サンドボックス"
            element={
              <ProtectedRoute role="TEACHER">
                <MainLandmark>
                  <SandboxPage />
                </MainLandmark>
              </ProtectedRoute>
            }
          />
          <Route path="*" title="ページが見つかりません" element={<NotFoundPage />} />
          </Routes>
          </Suspense>
          </PageErrorBoundary>
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}

export default App;
