import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  all,
  count,
  createExam,
  draftBody,
  fakeProgram,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
} from './helpers.ts';

// 受験した端末 (lib/attemptDevices.ts) and 問題の順番を生徒ごとに変える (lib/taskOrder.ts).

before(startServer);
after(stopServer);
beforeEach(resetDb);

const CODE = fakeProgram({ out: ['3', '30'] });

describe('受験した端末', () => {
  it('is recorded per browser and shown to teachers only', async () => {
    const { client: teacher } = await signupTeacher();
    const one = await signup('s001');
    const two = await signup('s002');
    const { examId, tasks } = await createExam(teacher, {});
    const taskId = tasks[0]!.id;
    const start = (who: typeof one) => who.client.post(`/api/student/exams/${examId}/attempts`);
    await start(one);
    await one.client.put(`/api/student/tasks/${taskId}/draft`, draftBody(CODE));
    await one.client.get(`/api/student/exams/${examId}/live`);
    expect(await count('attempt_devices')).toBe(1);

    // s002 goes on in s001's browser.
    await start(two);
    two.client.sameBrowserAs(one.client);
    await two.client.get(`/api/student/tasks/${taskId}`);
    const seen = [(await start(one)).body, await submitAndGrade(one.client, examId), await submitAndGrade(two.client, examId)];
    expect(JSON.stringify(seen)).not.toContain('127.0.0.1');

    const { students } = (await teacher.get(`/api/exams/${examId}/results`)).body;
    expect(students.map((s: { devices: { device: number; ip: string }[] }) => s.devices.map((d) => [d.device, d.ip]))).toEqual([
      [[1, '127.0.0.1']],
      [[1, '127.0.0.1'], [2, '127.0.0.1']],
    ]);
    const kinds = students.map((s: { signals: { kind: string }[] }) => s.signals.map((x) => x.kind));
    expect(kinds[0]).toContain('SHARED_DEVICE');
    expect(kinds[1]).toContain('SEVERAL_DEVICES');
    const csv = (await teacher.get(`/api/exams/${examId}/results/csv`)).text;
    expect(csv).toContain('端末の数,接続元の IP アドレス');
    expect(csv).toContain(',2,127.0.0.1,');

    // It goes with the attempt.
    await teacher.delete(`/api/exams/${examId}/students/${two.userId}/results`);
    expect(await count('attempt_devices')).toBe(1);
  });

  it('leaves the address out with RECORD_CLIENT_IP=false, and still tells the browsers apart', async () => {
    process.env.RECORD_CLIENT_IP = 'false';
    try {
      const { client: teacher } = await signupTeacher();
      const one = await signup('s001');
      const two = await signup('s002');
      const { examId, tasks } = await createExam(teacher, {});
      for (const who of [one, two]) {
        await who.client.post(`/api/student/exams/${examId}/attempts`);
        await who.client.put(`/api/student/tasks/${tasks[0]!.id}/draft`, draftBody(CODE));
        await submitAndGrade(who.client, examId);
      }
      const rows = await all('attempt_devices');
      expect(rows.map((r) => r.ip)).toEqual(['', '']);
      expect(new Set(rows.map((r) => r.deviceId)).size).toBe(2);
      expect((await teacher.get(`/api/exams/${examId}/results/csv`)).text).not.toContain('127.0.0.1');
    } finally {
      delete process.env.RECORD_CLIENT_IP;
    }
  });

  it('keeps the browser’s id over a logout and another login', async () => {
    const { client, password } = { ...(await signup('s001')), password: 'password123' };
    const id = client.cookieValue('device_id');
    expect(id).toMatch(/^[\w-]{22}$/);
    await client.post('/api/auth/logout');
    await client.post('/api/auth/login', { studentNumber: 's001', password });
    expect(client.cookieValue('device_id')).toBe(id);
  });
});

describe('問題の順番を生徒ごとに変える', () => {
  it('numbers the tasks the same way on every page of a student', async () => {
    const { client: teacher } = await signupTeacher();
    const { examId, tasks } = await createExam(teacher, { tasks: [{}, {}, {}, {}, {}, {}] });
    expect((await teacher.patch(`/api/exams/${examId}`, { shuffleTasks: true, resultsReleased: true })).status).toBe(200);
    const { client, userId } = await signup('s001');
    const other = await signup('s002');
    await client.post(`/api/student/exams/${examId}/attempts`);
    type Listed = { id: string; order: number };
    const listed = async (c: typeof client): Promise<Listed[]> => (await c.get(`/api/student/exams/${examId}`)).body.exam.tasks;
    const mine = await listed(client);
    expect(mine.map((t) => t.order)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(mine.map((t) => t.id).join() === (await listed(other.client)).map((t) => t.id).join()).toBe(false);

    const numbers = Object.fromEntries(mine.map((t) => [t.id, t.order]));
    for (const { id } of mine) {
      expect((await client.get(`/api/student/tasks/${id}`)).body.task.order).toBe(numbers[id]);
      await client.put(`/api/student/tasks/${id}/draft`, draftBody(CODE));
    }
    const review: Listed[] = (await client.get(`/api/student/exams/${examId}/attempt`)).body.tasks;
    expect(review.map((t) => t.id)).toEqual(mine.map((t) => t.id));

    // Not while someone is answering.
    expect((await teacher.patch(`/api/exams/${examId}`, { shuffleTasks: false })).status).toBe(409);
    await submitAndGrade(client, examId);

    const result = (await client.get(`/api/student/exams/${examId}/result`)).body;
    expect(result.exam.tasks.map((t: Listed) => t.id)).toEqual(mine.map((t) => t.id));
    const last = mine.at(-1)!;
    expect((await client.get(`/api/student/exams/${examId}/result/tasks/${last.id}`)).body.task.order).toBe(5);
    const saved = (await client.get('/api/student/my-code')).body.exams[0].tasks;
    expect(saved.map((t: { number: number }) => t.number)).toEqual([1, 2, 3, 4, 5, 6]);

    // The teacher keeps the exam's order, and is told the student's.
    const results = (await teacher.get(`/api/exams/${examId}/results`)).body;
    expect(results.tasks.map((t: Listed) => t.id)).toEqual(tasks.map((t) => t.id));
    const row = results.students.find((s: { id: string }) => s.id === userId);
    expect(row.taskNumbers.map((n: number) => tasks[n - 1]!.id)).toEqual(mine.map((t) => t.id));

    // A copy keeps the setting; a practice copy has no use for it.
    await teacher.post(`/api/exams/${examId}/duplicate`, {});
    await teacher.post(`/api/exams/${examId}/duplicate`, { as: 'PRACTICE' });
    const copies = (await all('exams')).filter((e) => e.id !== examId);
    expect(copies.map((e) => [e.mode, e.shuffleTasks]).sort()).toEqual([['EXAM', true], ['PRACTICE', false]]);
  });
});
