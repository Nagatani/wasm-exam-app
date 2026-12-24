import { apiFetch, ApiError } from './client';
import type { UserProfile } from '../types/user';

interface UserResponse {
  user: UserProfile;
}

export function signUp(studentNumber: string, password: string, displayName: string) {
  return apiFetch<UserResponse>('/api/auth/signup', {
    method: 'POST',
    // Without a name the server uses the number.
    body: JSON.stringify({ studentNumber, password, displayName: displayName || undefined }),
  });
}

// false once ALLOW_SIGNUP=false on the server and the bootstrap teacher exists.
export function getSignupStatus() {
  return apiFetch<{ signupOpen: boolean }>('/api/auth/signup-status');
}

export function logIn(studentNumber: string, password: string) {
  return apiFetch<UserResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ studentNumber, password }),
  });
}

export function logOut() {
  return apiFetch<void>('/api/auth/logout', { method: 'POST' });
}

// Without the current password: only the forced first change, within minutes
// of logging in (401 afterwards).
export function changePassword(currentPassword: string | undefined, newPassword: string) {
  return apiFetch<{ ok: true }>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export function getRecoveryCodesStatus() {
  return apiFetch<{ remaining: number; total: number }>('/api/auth/recovery-codes/status');
}

export function regenerateRecoveryCodes(currentPassword: string) {
  return apiFetch<{ codes: string[] }>('/api/auth/recovery-codes/regenerate', {
    method: 'POST',
    body: JSON.stringify({ currentPassword }),
  });
}

export function resetPasswordWithRecoveryCode(
  studentNumber: string,
  recoveryCode: string,
  newPassword: string,
) {
  return apiFetch<{ ok: true }>('/api/auth/reset-with-recovery-code', {
    method: 'POST',
    body: JSON.stringify({ studentNumber, recoveryCode, newPassword }),
  });
}

export function requestPasswordReset(studentNumber: string) {
  return apiFetch<{ ok: true }>('/api/auth/request-password-reset', {
    method: 'POST',
    body: JSON.stringify({ studentNumber }),
  });
}

export async function fetchMe(): Promise<UserProfile | null> {
  try {
    const { user } = await apiFetch<UserResponse>('/api/auth/me');
    return user;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}
