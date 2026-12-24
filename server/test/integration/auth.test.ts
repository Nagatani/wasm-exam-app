import { createHash } from 'node:crypto';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { expect, spyOn } from '../expect.ts';
import { Client, getBaseUrl, PASSWORD, resetDb, signup, signupTeacher, startServer, stopServer, count, one, all, update, insert } from './helpers.ts';
import { clearSessionCache, purgeStaleSessions } from '../../src/lib/session.ts';

before(startServer);
after(stopServer);
beforeEach(resetDb);

describe('signup / login / logout', () => {
  it('the first account becomes TEACHER, every later one STUDENT', async () => {
    const first = new Client();
    const a = await first.post('/api/auth/signup', { studentNumber: 'admin01', password: PASSWORD });
    expect(a.status).toBe(201);
    expect(a.body.user.role).toBe('TEACHER');

    const b = await new Client().post('/api/auth/signup', { studentNumber: 's001', password: PASSWORD });
    expect(b.status).toBe(201);
    expect(b.body.user.role).toBe('STUDENT');
  });

  it('ignores any role field in the signup body', async () => {
    await signupTeacher();
    const res = await new Client().post('/api/auth/signup', {
      studentNumber: 's001',
      password: PASSWORD,
      role: 'TEACHER',
    });
    expect(res.body.user.role).toBe('STUDENT');
  });

  it('rejects a duplicate student number and a short password', async () => {
    await signupTeacher();
    await signup('s001');
    expect((await new Client().post('/api/auth/signup', { studentNumber: 's001', password: PASSWORD })).status).toBe(409);
    expect((await new Client().post('/api/auth/signup', { studentNumber: 's002', password: 'short' })).status).toBe(400);
  });

  it('stores only a hash of the password and of the session token', async () => {
    const { client, userId } = await signupTeacher();
    const user = await one('users', { id: userId });
    expect(user.passwordHash).not.toContain(PASSWORD);
    const token = client.cookieValue('session_token');
    expect(token).toBeTruthy();
    const sessions = await all('sessions', { userId });
    expect(sessions).toHaveLength(1);
    // The row holds the SHA-256 of the cookie's token, never the token.
    expect(sessions[0].tokenHash).toBe(createHash('sha256').update(token!).digest('hex'));
    expect(JSON.stringify(sessions)).not.toContain(token!);
    expect((await client.get('/api/auth/me')).status).toBe(200);
  });

  it('login with a wrong password → 401, correct → session', async () => {
    await signupTeacher();
    const c = new Client();
    expect((await c.post('/api/auth/login', { studentNumber: 'teacher01', password: 'wrongpass1' })).status).toBe(401);
    expect((await c.get('/api/auth/me')).status).toBe(401);
    expect((await c.post('/api/auth/login', { studentNumber: 'teacher01', password: PASSWORD })).status).toBe(200);
    expect((await c.get('/api/auth/me')).body.user.studentNumber).toBe('teacher01');
  });

  it('logout revokes the session server-side (a replayed cookie no longer works)', async () => {
    const { client } = await signupTeacher();
    // Keep a copy of the cookie jar state before logging out.
    const replay = Object.assign(Object.create(Object.getPrototypeOf(client)), client) as Client;
    expect((await client.post('/api/auth/logout')).status).toBe(204);
    expect((await client.get('/api/auth/me')).status).toBe(401);
    expect((await replay.get('/api/auth/me')).status).toBe(401);
  });

  it('change-password verifies the current password, then clears mustChangePassword', async () => {
    const { client, userId } = await signupTeacher();
    await update('users', { id: userId }, { mustChangePassword: true, initialPassword: 'INITPASS' });
    expect(
      (await client.post('/api/auth/change-password', { currentPassword: 'nope', newPassword: 'newpassword1' })).status,
    ).toBe(401);
    const ok = await client.post('/api/auth/change-password', {
      currentPassword: PASSWORD,
      newPassword: 'newpassword1',
    });
    expect(ok.status).toBe(200);
    const user = await one('users', { id: userId });
    expect(user.mustChangePassword).toBe(false);
    expect(user.initialPassword).toBeNull();
    expect((await new Client().post('/api/auth/login', { studentNumber: 'teacher01', password: 'newpassword1' })).status).toBe(200);
  });

  it('the forced first change skips the current password only right after logging in', async () => {
    const { client, userId } = await signupTeacher();
    const change = (body: object) => client.post('/api/auth/change-password', body);
    // An ordinary change always needs it.
    expect((await change({ newPassword: 'newpassword1' })).status).toBe(400);
    await update('users', { id: userId }, { mustChangePassword: true });
    clearSessionCache();
    // The initial password itself is still refused as the new one.
    expect((await change({ newPassword: PASSWORD })).status).toBe(400);
    const { expiresAt } = await one('sessions', { userId });
    await update('sessions', { userId }, { expiresAt: new Date(expiresAt.getTime() - 6 * 60_000) });
    expect((await change({ newPassword: 'newpassword1' })).status).toBe(401);
    await update('sessions', { userId }, { expiresAt });
    expect((await change({ newPassword: 'newpassword1' })).status).toBe(200);
    expect((await new Client().post('/api/auth/login', { studentNumber: 'teacher01', password: 'newpassword1' })).status).toBe(200);
  });

  it('a malformed login body is a 400 with the same message as a wrong password', async () => {
    await signupTeacher();
    const wrong = await new Client().post('/api/auth/login', { studentNumber: 'teacher01', password: 'wrongpass1' });
    for (const body of [{}, { studentNumber: 'teacher01' }, { studentNumber: 'teacher01', password: 'short' }, { studentNumber: 1, password: 2 }]) {
      const res = await new Client().post('/api/auth/login', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error).toBe(wrong.body.error);
    }
  });

  it('change-password refuses the current password as the new one, and a short one', async () => {
    const { client } = await signupTeacher();
    const same = await client.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: PASSWORD });
    expect(same.status).toBe(400);
    expect(same.body.error).toMatch(/異なるパスワード/);
    expect((await client.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'short' })).status).toBe(
      400,
    );
    // Nothing changed: the old password still logs in.
    expect((await new Client().post('/api/auth/login', { studentNumber: 'teacher01', password: PASSWORD })).status).toBe(200);
  });

  it('change-password signs out every other session and keeps this one', async () => {
    const { client } = await signupTeacher();
    const other = new Client();
    expect((await other.post('/api/auth/login', { studentNumber: 'teacher01', password: PASSWORD })).status).toBe(200);
    expect(
      (await client.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'newpassword1' })).status,
    ).toBe(200);
    expect((await client.get('/api/auth/me')).status).toBe(200);
    expect((await other.get('/api/auth/me')).status).toBe(401);
  });

  it('two simultaneous signups of one number: one succeeds, the other is a 409 (not a 500)', async () => {
    await signupTeacher();
    const statuses = (
      await Promise.all(
        [0, 1, 2].map(() => new Client().post('/api/auth/signup', { studentNumber: 's001', password: PASSWORD })),
      )
    ).map((r) => r.status);
    expect(statuses.sort()).toEqual([201, 409, 409]);
  });
});

describe('role gating', () => {
  it('unauthenticated requests get 401 on every protected router', async () => {
    const anon = new Client();
    for (const path of [
      '/api/exams',
      '/api/courses',
      '/api/task-bank',
      '/api/student/exams',
      '/api/student/practice/exams',
      '/api/tasks/any',
      '/api/students/reset-requests',
      '/api/admin/service-health',
    ]) {
      expect((await anon.get(path)).status, path).toBe(401);
    }
    // Routers whose routes are all writes, and the per-route admin gates.
    for (const path of [
      '/api/uploads',
      '/api/students/bulk',
      '/api/admin/self-test',
      '/api/admin/promote-to-teacher',
      '/api/admin/clear-ip-lockout',
    ]) {
      expect((await anon.post(path, {})).status, path).toBe(401);
    }
    expect((await anon.patch('/api/test-cases/any', {})).status).toBe(401);
    expect((await anon.delete('/api/test-cases/any')).status).toBe(401);
  });

  it('a STUDENT gets 403 on teacher-only routes', async () => {
    await signupTeacher();
    const { client: student } = await signup('s001');
    expect((await student.get('/api/exams')).status).toBe(403);
    expect((await student.post('/api/exams', { title: 'x', timeLimitMinutes: 10 })).status).toBe(403);
    expect((await student.get('/api/courses')).status).toBe(403);
    expect((await student.post('/api/students/bulk', { students: [] })).status).toBe(403);
    expect((await student.post('/api/admin/promote-to-teacher', { targetStudentNumber: 's001' })).status).toBe(403);
    expect((await student.get('/api/admin/service-health')).status).toBe(403);
  });

  it('only a teacher can promote, and promotion takes effect', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const res = await teacher.post('/api/admin/promote-to-teacher', { targetStudentNumber: 's001' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('TEACHER');
    expect((await student.get('/api/exams')).status).toBe(200);
  });
});

// Each failed login runs a real scrypt hash, and these tests make ~20 of
// them — too slow for a short per-test timeout on a slow CI runner.
const MANY_LOGINS_TIMEOUT = { timeout: 30_000 };

describe('login rate limiting', MANY_LOGINS_TIMEOUT, () => {
  it('locks an account after 10 failures from the same IP, even with the right password', async () => {
    await signupTeacher();
    const c = new Client();
    for (let i = 0; i < 10; i += 1) {
      expect((await c.post('/api/auth/login', { studentNumber: 'teacher01', password: 'wrongpass1' })).status).toBe(401);
    }
    const locked = await c.post('/api/auth/login', { studentNumber: 'teacher01', password: PASSWORD });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    // A different account from the same IP isn't affected by that lockout.
    await signup('s001');
    expect((await new Client().post('/api/auth/login', { studentNumber: 's001', password: PASSWORD })).status).toBe(200);
  });

  it('a successful login resets the per-account failure count', async () => {
    await signupTeacher();
    const c = new Client();
    for (let i = 0; i < 9; i += 1) {
      await c.post('/api/auth/login', { studentNumber: 'teacher01', password: 'wrongpass1' });
    }
    expect((await c.post('/api/auth/login', { studentNumber: 'teacher01', password: PASSWORD })).status).toBe(200);
    for (let i = 0; i < 9; i += 1) {
      expect((await c.post('/api/auth/login', { studentNumber: 'teacher01', password: 'wrongpass1' })).status).toBe(401);
    }
    expect((await c.post('/api/auth/login', { studentNumber: 'teacher01', password: PASSWORD })).status).toBe(200);
  });
});

describe('password reset requests are rate-limited like logins', () => {
  it('the 11th request for one number from one IP is a 429, and no more requests are filed', async () => {
    await signupTeacher();
    await signup('s001');
    const anon = new Client();
    for (let i = 0; i < 10; i++) {
      expect((await anon.post('/api/auth/request-password-reset', { studentNumber: 's001' })).status).toBe(200);
    }
    expect((await anon.post('/api/auth/request-password-reset', { studentNumber: 's001' })).status).toBe(429);
    expect(await count('password_reset_requests')).toBe(1);
  });
});

describe('ALLOW_SIGNUP=false', () => {
  const original = process.env.ALLOW_SIGNUP;
  afterEach(() => {
    if (original === undefined) delete process.env.ALLOW_SIGNUP;
    else process.env.ALLOW_SIGNUP = original;
  });

  it('still lets the very first account (the bootstrap teacher) sign up, then closes signup', async () => {
    process.env.ALLOW_SIGNUP = 'false';
    expect((await new Client().get('/api/auth/signup-status')).body).toEqual({ signupOpen: true });
    const first = await new Client().post('/api/auth/signup', { studentNumber: 'admin01', password: PASSWORD });
    expect(first.status).toBe(201);
    expect(first.body.user.role).toBe('TEACHER');

    expect((await new Client().get('/api/auth/signup-status')).body).toEqual({ signupOpen: false });
    const second = await new Client().post('/api/auth/signup', { studentNumber: 's001', password: PASSWORD });
    expect(second.status).toBe(403);
    expect(await count('users')).toBe(1);
  });

  it('signup stays open by default', async () => {
    delete process.env.ALLOW_SIGNUP;
    await signupTeacher();
    expect((await new Client().get('/api/auth/signup-status')).body).toEqual({ signupOpen: true });
    expect((await new Client().post('/api/auth/signup', { studentNumber: 's001', password: PASSWORD })).status).toBe(201);
  });
});

describe('teacher password reset', MANY_LOGINS_TIMEOUT, () => {
  it('re-issues an initial password, forces a change, and signs the student out everywhere', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    expect((await student.get('/api/auth/me')).status).toBe(200);

    const res = await teacher.post('/api/students/reset-password', { studentNumber: 's001' });
    expect(res.status).toBe(200);
    const newPassword: string = res.body.initialPassword;
    expect(newPassword).toMatch(/^[A-Za-z0-9]{12}$/);

    // Old session is revoked; old password no longer works; new one does.
    expect((await student.get('/api/auth/me')).status).toBe(401);
    expect((await new Client().post('/api/auth/login', { studentNumber: 's001', password: PASSWORD })).status).toBe(401);
    const relogin = new Client();
    expect((await relogin.post('/api/auth/login', { studentNumber: 's001', password: newPassword })).status).toBe(200);
    expect((await relogin.get('/api/auth/me')).body.user.mustChangePassword).toBe(true);

    const user = await one('users', { id: userId });
    expect(user.initialPassword).toBe(newPassword);
  });

  it('lifts a login lockout on the account', async () => {
    const { client: teacher } = await signupTeacher();
    await signup('s001');
    const c = new Client();
    for (let i = 0; i < 10; i += 1) {
      await c.post('/api/auth/login', { studentNumber: 's001', password: 'wrongpass1' });
    }
    expect((await c.post('/api/auth/login', { studentNumber: 's001', password: PASSWORD })).status).toBe(429);
    const { body } = await teacher.post('/api/students/reset-password', { studentNumber: 's001' });
    expect((await c.post('/api/auth/login', { studentNumber: 's001', password: body.initialPassword })).status).toBe(200);
  });

  it('is teacher-only, refuses teacher accounts, and 404s an unknown student number', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    await signup('s002');
    expect((await student.post('/api/students/reset-password', { studentNumber: 's002' })).status).toBe(403);
    expect((await teacher.post('/api/students/reset-password', { studentNumber: 'teacher01' })).status).toBe(400);
    expect((await teacher.post('/api/students/reset-password', { studentNumber: 'nobody' })).status).toBe(404);
  });
});

describe('teacher force-logout', () => {
  it('signs the student out of every session but keeps the password', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: a } = await signup('s001');
    const b = new Client();
    expect((await b.post('/api/auth/login', { studentNumber: 's001', password: PASSWORD })).status).toBe(200);

    const res = await teacher.post('/api/students/force-logout', { studentNumber: 's001' });
    expect(res.status).toBe(200);
    expect(res.body.revoked).toBe(2);
    expect((await a.get('/api/auth/me')).status).toBe(401);
    expect((await b.get('/api/auth/me')).status).toBe(401);

    // Same password still works; the teacher's own session is untouched.
    const c = new Client();
    expect((await c.post('/api/auth/login', { studentNumber: 's001', password: PASSWORD })).status).toBe(200);
    expect((await c.get('/api/auth/me')).body.user.mustChangePassword).toBe(false);
    expect((await teacher.get('/api/auth/me')).status).toBe(200);
  });

  it('is teacher-only, refuses teacher accounts, and 404s an unknown student number', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    await signup('s002');
    expect((await student.post('/api/students/force-logout', { studentNumber: 's002' })).status).toBe(403);
    expect((await teacher.post('/api/students/force-logout', { studentNumber: 'teacher01' })).status).toBe(400);
    expect((await teacher.post('/api/students/force-logout', { studentNumber: 'nobody' })).status).toBe(404);
  });
});

describe('stale session cleanup', () => {
  it('deletes expired and revoked sessions but keeps live ones', async () => {
    await signupTeacher();
    const { client: live, userId } = await signup('s001');
    const past = new Date(Date.now() - 60_000);
    await insert('sessions', [
      { userId, tokenHash: 'expired', expiresAt: past, revoked: false },
      { userId, tokenHash: 'revoked', expiresAt: new Date(Date.now() + 60_000), revoked: true },
    ]);

    expect(await purgeStaleSessions()).toBe(2);
    const left = await all('sessions', { userId });
    expect(left.map((s) => s.tokenHash)).not.toContain('expired');
    expect(left.map((s) => s.tokenHash)).not.toContain('revoked');
    expect((await live.get('/api/auth/me')).status).toBe(200);
  });
});

describe('security headers', () => {
  it('every response carries nosniff, a referrer policy and the cross-origin isolation pair', async () => {
    for (const path of ['/health', '/api/auth/me', '/api/auth/signup-status']) {
      const res = await new Client().get(path);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
      expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin');
      expect(res.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
    }
  });

  it('sends a report-only CSP by default and accepts violation reports', async () => {
    const res = await new Client().get('/api/auth/signup-status');
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(res.headers.get('content-security-policy-report-only')).toContain("default-src 'self'");

    const report = await fetch(`${getBaseUrl()}/api/csp-report`, {
      method: 'POST',
      headers: { 'content-type': 'application/csp-report' },
      body: JSON.stringify({
        'csp-report': { 'document-uri': 'http://x/student', 'violated-directive': 'script-src', 'blocked-uri': 'https://evil.example' },
      }),
    });
    expect(report.status).toBe(204);
  });

  it('accepts a flood of reports but logs at most 30 a minute, and refuses an oversized one', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const send = (body: string) =>
        fetch(`${getBaseUrl()}/api/csp-report`, {
          method: 'POST',
          headers: { 'content-type': 'application/csp-report' },
          body,
        });
      const report = JSON.stringify({ 'csp-report': { 'violated-directive': 'img-src', 'blocked-uri': 'data' } });
      for (let i = 0; i < 40; i++) expect((await send(report)).status).toBe(204);
      const logged = warn.mock.calls.filter(([line]) => String(line).startsWith('CSP violation')).length;
      expect(logged).toBeGreaterThan(0);
      expect(logged).toBeLessThanOrEqual(30);
      expect((await send(JSON.stringify({ 'csp-report': { pad: 'x'.repeat(20_000) } }))).status).toBe(413);
    } finally {
      warn.mockRestore();
    }
  });
});
