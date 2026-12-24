import { apiFetch, LONG_TIMEOUT_MS } from './client';
import type { BulkCreateResult } from '../types/course';

// Bulk-provision student accounts from a roster; optionally enrolls them all
// into `courseId`. Returns the generated initial passwords once (also
// re-viewable via the course roster until the student changes theirs).
export function bulkCreateStudents(input: {
  students: { studentNumber: string; displayName: string }[];
  courseId?: string | null;
}) {
  return apiFetch<BulkCreateResult>('/api/students/bulk', {
    method: 'POST', timeoutMs: LONG_TIMEOUT_MS,
    body: JSON.stringify(input),
  });
}

export interface Account {
  id: string;
  studentNumber: string;
  displayName: string;
  role: 'STUDENT' | 'TEACHER';
  isAdmin: boolean;
  // Can't sign in since then.
  disabledAt: string | null;
  courses: { id: string; name: string }[];
}

// Accounts by part of a number or name (at most 50).
export function searchAccounts(q: string, disabledOnly: boolean) {
  const params = new URLSearchParams({ q, status: disabledOnly ? 'disabled' : 'all' });
  return apiFetch<{ accounts: Account[]; truncated: boolean }>(`/api/students/search?${params}`);
}

// Whose number this is; 404 when nobody's.
export function lookupAccount(studentNumber: string) {
  return apiFetch<{ account: Account }>(`/api/students/lookup?${new URLSearchParams({ studentNumber })}`);
}

export function updateDisplayNames(updates: { studentNumber: string; displayName: string }[]) {
  return apiFetch<{ updated: number }>('/api/students/display-names', {
    method: 'POST',
    body: JSON.stringify({ updates }),
  });
}

export function setAccountsDisabled(studentNumbers: string[], disabled: boolean) {
  return apiFetch<{ changed: number; notFound: string[] }>('/api/students/set-disabled', {
    method: 'POST',
    body: JSON.stringify({ studentNumbers, disabled }),
  });
}

// Sign a student out of every device without changing their password.
export function forceLogoutStudent(studentNumber: string) {
  return apiFetch<{ studentNumber: string; displayName: string; revoked: number }>(
    '/api/students/force-logout',
    { method: 'POST', body: JSON.stringify({ studentNumber }) },
  );
}

// Re-issue a forgotten password: the account gets a new initial password
// (shown in the course roster until changed) + mustChangePassword, and every
// existing session of that student is signed out.
export function resetStudentPassword(studentNumber: string) {
  return apiFetch<{ studentNumber: string; displayName: string; initialPassword: string }>(
    '/api/students/reset-password',
    { method: 'POST', body: JSON.stringify({ studentNumber }) },
  );
}

export interface PendingResetRequest {
  id: string;
  createdAt: string;
  user: {
    id: string;
    studentNumber: string;
    displayName: string;
  };
}

export function listPasswordResetRequests() {
  return apiFetch<{ requests: PendingResetRequest[] }>('/api/students/reset-requests');
}

export function approvePasswordResetRequest(requestId: string) {
  return apiFetch<{ studentNumber: string; displayName: string; initialPassword: string }>(
    `/api/students/reset-requests/${encodeURIComponent(requestId)}/approve`,
    { method: 'POST' },
  );
}

export function rejectPasswordResetRequest(requestId: string) {
  return apiFetch<{ ok: true }>(
    `/api/students/reset-requests/${encodeURIComponent(requestId)}/reject`,
    { method: 'POST' },
  );
}
