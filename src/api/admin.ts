import { apiFetch, LONG_TIMEOUT_MS } from './client';
import type { RuntimeHosting } from '../../shared/apiTypes';
import type { UserProfile } from '../types/user';
import type { Language } from '../types/exam';

export interface ExecutionQueueMetrics {
  active: number;
  interactiveWaiting: number;
  backgroundWaiting: number;
  concurrency: number;
}

export interface GradingQueueMetrics {
  running: number;
  queued: number;
  retrying: number;
  concurrency: number;
}

// Mirrors server/src/lib/gradingBacklog.ts.
export interface GradingBacklog {
  waiting: number;
  oldestSubmittedAt: string | null;
  // Waiting too long: the teacher should look.
  delayed: boolean;
  // Refused by the judge: a teacher has to act.
  rejected: number;
}

export interface WaitingAttempt {
  attemptId: string;
  examId: string;
  examTitle: string;
  studentNumber: string;
  displayName: string;
  submittedAt: string | null;
  failure: { count: number; message: string; at: string; rejected: { taskId: string; taskTitle: string } | null } | null;
}

export interface ServiceHealth {
  db: 'ok' | 'error';
  judge: 'ok' | 'error' | 'disabled';
  dbClockOffsetMs?: number | null;
  serverNow?: string;
  metrics?: {
    execution: ExecutionQueueMetrics;
    grading: GradingQueueMetrics;
  };
  backlog?: GradingBacklog | null;
  waitingAttempts?: WaitingAttempt[];
}

export function retryGrading() {
  return apiFetch<{ queued: number }>('/api/admin/grading/retry', { method: 'POST', body: '{}' });
}

export function getServiceHealth() {
  return apiFetch<ServiceHealth>('/api/admin/service-health');
}

// Mirrors server/src/lib/selfTest.ts.
export interface LanguageSelfTest {
  language: Language;
  ok: boolean;
  status: 'AC' | 'WA' | 'CE' | 'TLE' | 'MLE' | 'ERROR';
  ms: number;
  error?: string;
}

export interface SelfTestReport {
  ok: boolean;
  db: 'ok' | 'error';
  judge: 'ok' | 'error' | 'disabled';
  languages: LanguageSelfTest[];
}

// 採点環境の自己診断: a known-good program in every language through the
// judge and the server's verdict logic.
export function runSelfTest() {
  return apiFetch<SelfTestReport>('/api/admin/self-test', { method: 'POST', timeoutMs: LONG_TIMEOUT_MS, body: '{}' });
}

export function getRuntimeHosting() {
  return apiFetch<RuntimeHosting<string>>('/api/admin/runtimes');
}

export function refreshRuntimes() {
  return apiFetch<RuntimeHosting<string>>('/api/admin/runtimes/refresh', { method: 'POST', body: '{}' });
}

export function promoteToTeacher(targetStudentNumber: string) {
  return apiFetch<{ user: UserProfile }>('/api/admin/promote-to-teacher', {
    method: 'POST',
    body: JSON.stringify({ targetStudentNumber }),
  });
}

// Administrators only; 409 while they are an administrator or have exams.
export function demoteTeacher(targetStudentNumber: string) {
  return apiFetch<{ user: UserProfile }>('/api/admin/demote-teacher', {
    method: 'POST',
    body: JSON.stringify({ targetStudentNumber }),
  });
}

export function clearIpLockout(ip?: string) {
  return apiFetch<{ cleared: number }>('/api/admin/clear-ip-lockout', {
    method: 'POST',
    body: JSON.stringify(ip ? { ip } : {}),
  });
}

export interface LoginLock {
  ip: string;
  // null = everyone from the address.
  studentNumber: string | null;
  until: string;
}

export function listLoginLocks() {
  return apiFetch<{ locks: LoginLock[] }>('/api/admin/login-locks');
}

export function clearAccountLockout(studentNumber: string) {
  return apiFetch<{ cleared: boolean }>('/api/admin/clear-account-lockout', {
    method: 'POST',
    body: JSON.stringify({ studentNumber }),
  });
}

// Administrators only: everything `from` created becomes `to`'s.
export function transferExams(fromStudentNumber: string, toStudentNumber: string, keepAsEditor: boolean) {
  return apiFetch<{ transferred: number }>('/api/admin/transfer-exams', {
    method: 'POST',
    body: JSON.stringify({ fromStudentNumber, toStudentNumber, keepAsEditor }),
  });
}

export interface AuditLog {
  id: string;
  at: string;
  actorLabel: string;
  action: string;
  actionLabel: string;
  examId: string | null;
  examTitle: string | null;
  subject: string | null;
  detail: string;
}

// 操作履歴, newest first, a page at a time.
export function listAuditLogs({ examId, q, offset }: { examId?: string; q?: string; offset?: number }) {
  const query = new URLSearchParams({ examId: examId ?? '', q: q ?? '', offset: String(offset ?? 0) });
  return apiFetch<{ logs: AuditLog[]; hasMore: boolean }>(`/api/admin/audit-logs?${query}`);
}

export interface TeacherAccount {
  id: string;
  studentNumber: string;
  displayName: string;
  // Administrator: may edit every exam (server/src/lib/examAccess.ts).
  isAdmin: boolean;
  disabledAt: string | null;
  // Exams and practice sets they created.
  examCount: number;
}

export function listTeachers() {
  return apiFetch<{ teachers: TeacherAccount[] }>('/api/admin/teachers');
}

// Administrators only; the last administrator can't be removed (409).
export function setAdmin(targetStudentNumber: string, isAdmin: boolean) {
  return apiFetch<{ user: UserProfile }>('/api/admin/set-admin', {
    method: 'POST',
    body: JSON.stringify({ targetStudentNumber, isAdmin }),
  });
}
