import { apiFetch } from './client';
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

export interface ServiceHealth {
  db: 'ok' | 'error';
  judge: 'ok' | 'error' | 'disabled';
  metrics?: {
    execution: ExecutionQueueMetrics;
    grading: GradingQueueMetrics;
  };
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
  return apiFetch<SelfTestReport>('/api/admin/self-test', { method: 'POST', body: '{}' });
}

export function promoteToTeacher(targetStudentNumber: string) {
  return apiFetch<{ user: UserProfile }>('/api/admin/promote-to-teacher', {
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
