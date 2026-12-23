import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { count, createExam, resetDb, signup, signupTeacher, sql, startServer, stopServer } from './helpers.ts';

// お知らせ (teacher-written notices on the students' dashboards) and the
// お試し試験 flag.

before(startServer);
after(stopServer);
beforeEach(resetDb);

async function course(teacher: Awaited<ReturnType<typeof signupTeacher>>['client'], name: string, students: string[]) {
  const { course } = (await teacher.post('/api/courses', { name })).body;
  await teacher.post(`/api/courses/${course.id}/enrollments`, { studentNumbers: students });
  return course.id as string;
}

describe('announcements', () => {
  it('reach every student or only a course, and stop after expiresAt', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: inA } = await signup('s001');
    const { client: outside } = await signup('s002');
    const courseA = await course(teacher, 'A組', ['s001']);

    expect((await teacher.post('/api/announcements', { title: '全員へ', body: '**明日**は休講' })).status).toBe(201);
    expect((await teacher.post('/api/announcements', { title: 'A組へ', courseId: courseA })).status).toBe(201);
    const expired = await teacher.post('/api/announcements', { title: '期限切れ', expiresAt: '2020-01-01T00:00:00Z' });
    expect(expired.status).toBe(201);

    const titles = async (c: typeof inA) =>
      ((await c.get('/api/student/announcements')).body.announcements as { title: string }[]).map((a) => a.title);
    expect(await titles(inA)).toEqual(['A組へ', '全員へ']);
    expect(await titles(outside)).toEqual(['全員へ']);
    const [first] = (await inA.get('/api/student/announcements')).body.announcements;
    expect(first.courseName).toBe('A組');
  });

  it('wait for startsAt, which then counts as their date', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { announcement } = (await teacher.post('/api/announcements', { title: '予約', startsAt: '2099-01-01T00:00:00Z' })).body;
    await teacher.post('/api/announcements', { title: '掲載中' });
    const seen = async () => (await student.get('/api/student/announcements')).body.announcements;
    expect((await seen()).map((a: { title: string }) => a.title)).toEqual(['掲載中']);
    await teacher.patch(`/api/announcements/${announcement.id}`, { startsAt: new Date(Date.now() - 1000).toISOString() });
    expect(await seen()).toHaveLength(2);
  });

  it('are teacher-only to write, editable and deletable', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    expect((await student.post('/api/announcements', { title: 'x' })).status).toBe(403);
    expect((await student.get('/api/announcements')).status).toBe(403);
    expect((await teacher.post('/api/announcements', { title: '' })).status).toBe(400);
    expect((await teacher.post('/api/announcements', { title: 'x', courseId: 'nope' })).status).toBe(400);

    const { announcement } = (await teacher.post('/api/announcements', { title: '初版', body: '本文' })).body;
    const patched = await teacher.patch(`/api/announcements/${announcement.id}`, { title: '改訂' });
    expect(patched.body.announcement).toMatchObject({ title: '改訂', body: '本文' });
    expect((await teacher.get('/api/announcements')).body.announcements[0].createdByName).toBe('teacher01');
    expect((await teacher.patch('/api/announcements/nope', { title: 'x' })).status).toBe(404);
    expect((await teacher.delete(`/api/announcements/${announcement.id}`)).status).toBe(204);
    expect(await count('announcements')).toBe(0);
  });

  it('go away with their course', async () => {
    const { client: teacher } = await signupTeacher();
    const courseA = await course(teacher, 'A組', []);
    await teacher.post('/api/announcements', { title: 'A組へ', courseId: courseA });
    await sql`DELETE FROM courses WHERE id = ${courseA}`;
    expect(await count('announcements')).toBe(0);
  });
});

describe('お試し試験', () => {
  it('is flagged on the student list and left out of the teacher dashboard scores', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const trial = await createExam(teacher, { title: 'お試し' });
    await createExam(teacher, { title: '本番' });
    expect((await teacher.patch(`/api/exams/${trial.examId}`, { isTrial: true })).status).toBe(200);

    const list = (await student.get('/api/student/exams')).body.exams as { title: string; isTrial: boolean }[];
    expect(Object.fromEntries(list.map((e) => [e.title, e.isTrial]))).toEqual({ お試し: true, 本番: false });

    const dashboard = (await teacher.get('/api/exams/dashboard')).body;
    const titles = dashboard.courses.flatMap((c: { exams: { title: string }[] }) => c.exams.map((e) => e.title));
    expect(titles).toEqual(['本番']);
  });
});
