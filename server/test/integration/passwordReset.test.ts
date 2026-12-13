import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client, resetDb, startServer, stopServer } from './helpers';

beforeAll(startServer);
afterAll(stopServer);
beforeEach(resetDb);

describe('recovery codes (self-service password reset)', () => {
  it('issues 5 codes after verifying currentPassword, resets password once, and revokes existing sessions', async () => {
    const teacher = new Client();
    expect((await teacher.request('POST', '/api/auth/signup', { studentNumber: 'T001', password: 'password123' })).status).toBe(201);

    const student = new Client();
    expect((await student.request('POST', '/api/auth/signup', { studentNumber: 'S001', password: 'oldpassword1' })).status).toBe(201);

    // Initially no recovery codes issued.
    const status0 = await student.request<{ remaining: number; total: number }>('GET', '/api/auth/recovery-codes/status');
    expect(status0.status).toBe(200);
    expect(status0.body).toEqual({ remaining: 0, total: 0 });

    // Wrong currentPassword is rejected.
    const badRegen = await student.request('POST', '/api/auth/recovery-codes/regenerate', {
      currentPassword: 'wrongpassword',
    });
    expect(badRegen.status).toBe(401);

    // Issue 5 recovery codes.
    const regen = await student.request<{ codes: string[] }>('POST', '/api/auth/recovery-codes/regenerate', {
      currentPassword: 'oldpassword1',
    });
    expect(regen.status).toBe(201);
    expect(regen.body.codes).toHaveLength(5);

    const status1 = await student.request<{ remaining: number; total: number }>('GET', '/api/auth/recovery-codes/status');
    expect(status1.body).toEqual({ remaining: 5, total: 5 });

    // Unauthenticated reset with wrong code fails (401).
    const anon = new Client();
    const wrongReset = await anon.request('POST', '/api/auth/reset-with-recovery-code', {
      studentNumber: 'S001',
      recoveryCode: 'AAAA-BBBB-CCCC',
      newPassword: 'newpassword1',
    });
    expect(wrongReset.status).toBe(401);

    // Reset with a valid code (lowercase & without hyphens) succeeds.
    const firstCode = regen.body.codes[0]!.replace(/-/g, '').toLowerCase();
    const okReset = await anon.request('POST', '/api/auth/reset-with-recovery-code', {
      studentNumber: 'S001',
      recoveryCode: firstCode,
      newPassword: 'newpassword1',
    });
    expect(okReset.status).toBe(200);

    // Previous session was revoked.
    expect((await student.request('GET', '/api/auth/me')).status).toBe(401);

    // Reusing the same recovery code fails.
    const reuse = await anon.request('POST', '/api/auth/reset-with-recovery-code', {
      studentNumber: 'S001',
      recoveryCode: regen.body.codes[0],
      newPassword: 'anotherpassword',
    });
    expect(reuse.status).toBe(401);

    // New password works, and remaining count decremented to 4/5.
    const login = await anon.request('POST', '/api/auth/login', {
      studentNumber: 'S001',
      password: 'newpassword1',
    });
    expect(login.status).toBe(200);

    const status2 = await anon.request<{ remaining: number; total: number }>('GET', '/api/auth/recovery-codes/status');
    expect(status2.body).toEqual({ remaining: 4, total: 5 });
  });

  it('also allows a TEACHER account to recover via recovery code', async () => {
    const teacher = new Client();
    expect((await teacher.request('POST', '/api/auth/signup', { studentNumber: 'T001', password: 'teacherpass1' })).status).toBe(201);
    const regen = await teacher.request<{ codes: string[] }>('POST', '/api/auth/recovery-codes/regenerate', {
      currentPassword: 'teacherpass1',
    });
    expect(regen.status).toBe(201);

    const anon = new Client();
    const reset = await anon.request('POST', '/api/auth/reset-with-recovery-code', {
      studentNumber: 'T001',
      recoveryCode: regen.body.codes[0],
      newPassword: 'teacherpass2',
    });
    expect(reset.status).toBe(200);

    const login = await anon.request('POST', '/api/auth/login', {
      studentNumber: 'T001',
      password: 'teacherpass2',
    });
    expect(login.status).toBe(200);
  });
});

describe('student password-reset request -> teacher approval', () => {
  it('prevents account enumeration, deduplicates pending requests, and lets teacher approve or reject', async () => {
    const teacher = new Client();
    expect((await teacher.request('POST', '/api/auth/signup', { studentNumber: 'T001', password: 'teacherpass1' })).status).toBe(201);

    const s1 = new Client();
    expect((await s1.request('POST', '/api/auth/signup', { studentNumber: 'S001', password: 'studentpass1' })).status).toBe(201);
    const s2 = new Client();
    expect((await s2.request('POST', '/api/auth/signup', { studentNumber: 'S002', password: 'studentpass2' })).status).toBe(201);

    const anon = new Client();
    // Unknown ID and TEACHER ID still return 200 { ok: true } (no enumeration).
    expect((await anon.request('POST', '/api/auth/request-password-reset', { studentNumber: 'NO_SUCH_ID' })).status).toBe(200);
    expect((await anon.request('POST', '/api/auth/request-password-reset', { studentNumber: 'T001' })).status).toBe(200);

    // Duplicate requests from S001 create only one PENDING row.
    expect((await anon.request('POST', '/api/auth/request-password-reset', { studentNumber: 'S001' })).status).toBe(200);
    expect((await anon.request('POST', '/api/auth/request-password-reset', { studentNumber: 'S001' })).status).toBe(200);
    expect((await anon.request('POST', '/api/auth/request-password-reset', { studentNumber: 'S002' })).status).toBe(200);

    // Students cannot list requests.
    expect((await s1.request('GET', '/api/students/reset-requests')).status).toBe(403);

    // Teacher sees exactly 2 pending requests (S001 and S002).
    const list = await teacher.request<{ requests: { id: string; user: { studentNumber: string } }[] }>(
      'GET',
      '/api/students/reset-requests',
    );
    expect(list.status).toBe(200);
    expect(list.body.requests.map((r) => r.user.studentNumber)).toEqual(['S001', 'S002']);

    // Approve S001 -> issues new initialPassword, forces password change, revokes s1 session.
    const approve = await teacher.request<{ studentNumber: string; initialPassword: string }>(
      'POST',
      `/api/students/reset-requests/${list.body.requests[0]!.id}/approve`,
    );
    expect(approve.status).toBe(200);
    expect(approve.body.studentNumber).toBe('S001');
    expect(approve.body.initialPassword.length).toBeGreaterThanOrEqual(10);
    expect((await s1.request('GET', '/api/auth/me')).status).toBe(401);

    const relogin = await anon.request<{ user: { mustChangePassword: boolean } }>('POST', '/api/auth/login', {
      studentNumber: 'S001',
      password: approve.body.initialPassword,
    });
    expect(relogin.status).toBe(200);
    expect(relogin.body.user.mustChangePassword).toBe(true);

    // Reject S002 -> leaves password unchanged and removes from pending list.
    const reject = await teacher.request('POST', `/api/students/reset-requests/${list.body.requests[1]!.id}/reject`);
    expect(reject.status).toBe(200);
    expect((await s2.request('GET', '/api/auth/me')).status).toBe(200);
    // The old password still works and no change is forced.
    const s2Login = await new Client().request<{ user: { mustChangePassword: boolean } }>('POST', '/api/auth/login', {
      studentNumber: 'S002',
      password: 'studentpass2',
    });
    expect(s2Login.status).toBe(200);
    expect(s2Login.body.user.mustChangePassword).toBe(false);

    const listAfter = await teacher.request<{ requests: unknown[] }>('GET', '/api/students/reset-requests');
    expect(listAfter.body.requests).toHaveLength(0);
  });
});
