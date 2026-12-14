import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { resetLoginRateLimit } from '../../src/lib/loginRateLimit.ts';
import { Client, resetDb, startServer, stopServer } from './helpers.ts';

before(startServer);
after(stopServer);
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

describe('recovery code brute force', () => {
  it('locks the number out after 10 wrong codes, even with a right code', async () => {
    const teacher = new Client();
    await teacher.post('/api/auth/signup', { studentNumber: 'T001', password: 'teacherpass1' });
    const regen = await teacher.post<{ codes: string[] }>('/api/auth/recovery-codes/regenerate', {
      currentPassword: 'teacherpass1',
    });
    const anon = new Client();
    const attempt = (recoveryCode: string) =>
      anon.post('/api/auth/reset-with-recovery-code', { studentNumber: 'T001', recoveryCode, newPassword: 'newpassword1' });
    for (let i = 0; i < 10; i++) expect((await attempt('AAAA-BBBB-CCCC')).status).toBe(401);
    const locked = await attempt(regen.body.codes[0]!);
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    // The lockout is shared with /login. Once it is lifted, the password is
    // unchanged and the code still works.
    expect((await new Client().post('/api/auth/login', { studentNumber: 'T001', password: 'teacherpass1' })).status).toBe(
      429,
    );
    resetLoginRateLimit();
    expect((await attempt(regen.body.codes[0]!)).status).toBe(200);
    expect((await new Client().post('/api/auth/login', { studentNumber: 'T001', password: 'newpassword1' })).status).toBe(
      200,
    );
  });

  it('rejects a malformed body with 400', async () => {
    const anon = new Client();
    expect((await anon.post('/api/auth/reset-with-recovery-code', { studentNumber: 'T001' })).status).toBe(400);
    expect(
      (await anon.post('/api/auth/reset-with-recovery-code', { studentNumber: 'T001', recoveryCode: 'AAAA-BBBB-CCCC', newPassword: 'short' }))
        .status,
    ).toBe(400);
  });
});

// Signs up T001 (teacher) and two students, files reset requests for both
// students and returns the pending list keyed by student number.
async function twoPendingRequests() {
  const teacher = new Client();
  expect((await teacher.post('/api/auth/signup', { studentNumber: 'T001', password: 'teacherpass1' })).status).toBe(201);
  const s1 = new Client();
  expect((await s1.post('/api/auth/signup', { studentNumber: 'S001', password: 'studentpass1' })).status).toBe(201);
  const s2 = new Client();
  expect((await s2.post('/api/auth/signup', { studentNumber: 'S002', password: 'studentpass2' })).status).toBe(201);
  const anon = new Client();
  expect((await anon.post('/api/auth/request-password-reset', { studentNumber: 'S001' })).status).toBe(200);
  expect((await anon.post('/api/auth/request-password-reset', { studentNumber: 'S002' })).status).toBe(200);
  const list = await teacher.get<{ requests: { id: string; user: { studentNumber: string } }[] }>(
    '/api/students/reset-requests',
  );
  // Look requests up by number: two filed in the same millisecond can come
  // back in either order.
  const idOf = (n: string) => list.body.requests.find((r) => r.user.studentNumber === n)!.id;
  return { teacher, s1, s2, anon, list, idOf };
}

describe('student password-reset request -> teacher approval', () => {
  it('answers 200 for unknown and teacher numbers alike (no enumeration) and files only student requests', async () => {
    const { anon, teacher, list } = await twoPendingRequests();
    expect((await anon.post('/api/auth/request-password-reset', { studentNumber: 'NO_SUCH_ID' })).status).toBe(200);
    expect((await anon.post('/api/auth/request-password-reset', { studentNumber: 'T001' })).status).toBe(200);
    // A repeated request doesn't file a second one.
    expect((await anon.post('/api/auth/request-password-reset', { studentNumber: 'S001' })).status).toBe(200);
    expect(list.body.requests.map((r) => r.user.studentNumber).sort()).toEqual(['S001', 'S002']);
    const after = await teacher.get<{ requests: unknown[] }>('/api/students/reset-requests');
    expect(after.body.requests).toHaveLength(2);
    expect((await anon.post('/api/auth/request-password-reset', { studentNumber: 'a b' })).status).toBe(400);
  });

  it('only a teacher can list, approve or reject', async () => {
    const { s1, idOf } = await twoPendingRequests();
    expect((await s1.get('/api/students/reset-requests')).status).toBe(403);
    expect((await s1.post(`/api/students/reset-requests/${idOf('S002')}/approve`)).status).toBe(403);
    expect((await s1.post(`/api/students/reset-requests/${idOf('S002')}/reject`)).status).toBe(403);
  });

  it('approve issues a new initial password, forces a change and signs the student out', async () => {
    const { teacher, s1, anon, idOf } = await twoPendingRequests();
    const approve = await teacher.post<{ studentNumber: string; initialPassword: string }>(
      `/api/students/reset-requests/${idOf('S001')}/approve`,
    );
    expect(approve.status).toBe(200);
    expect(approve.body.studentNumber).toBe('S001');
    expect(approve.body.initialPassword.length).toBeGreaterThanOrEqual(10);
    expect((await s1.get('/api/auth/me')).status).toBe(401);

    const relogin = await anon.post<{ user: { mustChangePassword: boolean } }>('/api/auth/login', {
      studentNumber: 'S001',
      password: approve.body.initialPassword,
    });
    expect(relogin.status).toBe(200);
    expect(relogin.body.user.mustChangePassword).toBe(true);

    // The request is no longer pending: a second approve (or a reject) is a 404.
    expect((await teacher.post(`/api/students/reset-requests/${idOf('S001')}/approve`)).status).toBe(404);
    expect((await teacher.post(`/api/students/reset-requests/${idOf('S001')}/reject`)).status).toBe(404);
    expect((await teacher.post('/api/students/reset-requests/no-such-id/approve')).status).toBe(404);
  });

  it('reject leaves the password and the session alone', async () => {
    const { teacher, s2, idOf } = await twoPendingRequests();
    expect((await teacher.post(`/api/students/reset-requests/${idOf('S002')}/reject`)).status).toBe(200);
    expect((await s2.get('/api/auth/me')).status).toBe(200);
    const login = await new Client().post<{ user: { mustChangePassword: boolean } }>('/api/auth/login', {
      studentNumber: 'S002',
      password: 'studentpass2',
    });
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(false);
    const after = await teacher.get<{ requests: { user: { studentNumber: string } }[] }>('/api/students/reset-requests');
    expect(after.body.requests.map((r) => r.user.studentNumber)).toEqual(['S001']);
  });

  it('refuses to approve a request whose account has since become a teacher', async () => {
    const { teacher, idOf } = await twoPendingRequests();
    expect((await teacher.post('/api/admin/promote-to-teacher', { targetStudentNumber: 'S001' })).status).toBe(200);
    expect((await teacher.post(`/api/students/reset-requests/${idOf('S001')}/approve`)).status).toBe(400);
    // The (former student's) password is unchanged.
    expect((await new Client().post('/api/auth/login', { studentNumber: 'S001', password: 'studentpass1' })).status).toBe(
      200,
    );
  });
});
