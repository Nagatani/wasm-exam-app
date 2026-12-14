import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { createExam, getBaseUrl, prisma, resetDb, signupTeacher, startServer, stopServer } from './helpers.ts';

before(startServer);
after(stopServer);
beforeEach(resetDb);

// Request handling shared by every route: body size and parse errors, unknown
// paths, and the bounds on numeric / reference fields.

describe('request bodies', () => {
  it('accepts a JSON body well past express’s 100kb default (a sizable exam import)', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false });
    const file = JSON.parse((await teacher.get(`/api/tasks/${exam.tasks[0].id}/export`)).text);
    file.tasks[0].statementMarkdown = 'あ'.repeat(200_000); // ~600KB
    const res = await teacher.post(`/api/exams/${exam.examId}/tasks/import`, file);
    expect(res.status).toBe(201);
  });

  it('answers a malformed or oversized body with the usual JSON { error }', async () => {
    const { client: teacher } = await signupTeacher();
    const send = (body: string) =>
      fetch(`${getBaseUrl()}/api/exams`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: teacher.cookieHeader() },
        body,
      });
    const malformed = await send('{"title":');
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: 'リクエストの形式が正しくありません。' });
    const huge = await send(JSON.stringify({ title: 'x'.repeat(11 * 1024 * 1024) }));
    expect(huge.status).toBe(413);
    expect(await huge.json()).toEqual({ error: '送信するデータが大きすぎます。' });
  });
});

describe('unknown paths', () => {
  it('an unknown API path is a JSON 404, a missing static file a plain 404 — never index.html', async () => {
    const api = await fetch(`${getBaseUrl()}/api/no-such-route`);
    expect(api.status).toBe(404);
    expect(await api.json()).toEqual({ error: '見つかりません。' });
    for (const path of ['/uploads/missing.png', '/assets/index-old.js']) {
      const res = await fetch(`${getBaseUrl()}${path}`);
      expect(res.status, path).toBe(404);
      expect(await res.text(), path).toBe('');
    }
  });
});

describe('field bounds and references', () => {
  it('rejects out-of-range numbers with 400 instead of a database error', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false });
    const huge = 2 ** 31;
    expect((await teacher.patch(`/api/tasks/${exam.tasks[0].id}`, { points: huge })).status).toBe(400);
    expect((await teacher.patch(`/api/tasks/${exam.tasks[0].id}`, { order: huge })).status).toBe(400);
    expect((await teacher.patch(`/api/test-cases/${exam.tasks[0].testCaseIds[0]}`, { order: -1 })).status).toBe(400);
    expect((await teacher.patch(`/api/exams/${exam.examId}`, { timeLimitMinutes: huge })).status).toBe(400);
    expect((await teacher.patch(`/api/exams/${exam.examId}`, { maxAttempts: 101 })).status).toBe(400);
    expect((await teacher.post(`/api/exams/${exam.examId}/tasks`, { order: 0, title: 'x', points: huge })).status).toBe(400);
  });

  it('an unknown courseId is a 400 on exam create / update and bulk account creation', async () => {
    const { client: teacher } = await signupTeacher();
    const created = await teacher.post('/api/exams', { title: 'x', timeLimitMinutes: 30, courseId: 'nope' });
    expect(created.status).toBe(400);
    expect(created.body.error).toBe('指定したクラスが見つかりません。');
    const exam = await createExam(teacher, { publish: false });
    expect((await teacher.patch(`/api/exams/${exam.examId}`, { courseId: 'nope' })).status).toBe(400);
    const bulk = await teacher.post('/api/students/bulk', {
      students: [{ studentNumber: 's001', displayName: '生徒' }],
      courseId: 'nope',
    });
    expect(bulk.status).toBe(400);
    expect(await prisma.user.count({ where: { role: 'STUDENT' } })).toBe(0);
  });

  it('a new task keeps the comparison settings it was created with', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false });
    const res = await teacher.post(`/api/exams/${exam.examId}/tasks`, {
      order: 5,
      title: '小数',
      comparisonMode: 'FLOAT',
      floatTolerance: 0.01,
      allowPartialCredit: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.task).toMatchObject({ comparisonMode: 'FLOAT', floatTolerance: 0.01, allowPartialCredit: true });
  });
});
