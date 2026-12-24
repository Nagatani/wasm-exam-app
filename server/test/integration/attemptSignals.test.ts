import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  Client,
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

// 気になる点 (lib/attemptSignals.ts) on the results, 成績一覧 and the CSVs.

before(startServer);
after(stopServer);
beforeEach(resetDb);

// Long enough to be marked.
const padding = 'あ'.repeat(200);
const RIGHT = fakeProgram({ out: ['3', '30'], err: padding });
const WRONG = fakeProgram({ out: ['x', 'x'], err: padding });

type Signals = { signals: { kind: string }[] };
const kindsOf = (row: Signals) => row.signals.map((s) => s.kind);

async function setup() {
  const { client: teacher } = await signupTeacher();
  const pasted = await signup('s001');
  const typed = await signup('s002');
  const stuck = await signup('s003');
  await signup('s004');
  const courseId: string = (await teacher.post('/api/courses', { name: '演習A' })).body.course.id;
  await teacher.post(`/api/courses/${courseId}/enrollments`, { studentNumbers: ['s001', 's002', 's003', 's004'] });
  const exam = await createExam(teacher, { title: '第1回', courseId, maxAttempts: 2 });
  return { teacher, pasted, typed, stuck, courseId, examId: exam.examId, taskId: exam.tasks[0]!.id };
}

describe('気になる点', () => {
  it('marks a pasted answer and a stuck student, for teachers only', async () => {
    const { teacher, pasted, typed, stuck, courseId, examId, taskId } = await setup();
    const take = async (client: Client, code: string, keystrokeCount: number, events: unknown[]) => {
      await client.post(`/api/student/exams/${examId}/attempts`);
      expect((await client.post(`/api/student/tasks/${taskId}/activity`, { events })).status).toBe(200);
      await client.put(`/api/student/tasks/${taskId}/draft`, { ...draftBody(code), keystrokeCount });
      return submitAndGrade(client, examId);
    };
    const runs = Array.from({ length: 10 }, (_, i) => ({ type: 'RUN', ago: i, status: i % 2 ? 'WA' : 'CE' }));
    const result = await take(pasted.client, RIGHT, 3, [
      { type: 'LEAVE', ago: 30_000, seconds: 20 },
      { type: 'PASTE_EXTERNAL', ago: 5000, chars: 300 },
    ]);
    await take(typed.client, RIGHT, 400, [{ type: 'RUN', ago: 0, status: 'AC' }]);
    await take(stuck.client, WRONG, 400, runs);

    const { students } = (await teacher.get(`/api/exams/${examId}/results`)).body;
    expect(students.map(kindsOf)).toEqual([
      ['EXTERNAL_PASTE', 'PASTE_AFTER_LEAVE'],
      [],
      ['LOW_SCORE', 'STUCK'],
      [],
    ]);
    expect(students[2].activity.runCount).toBe(10);
    expect(students[2].activity.failedRunCount).toBe(10);

    const csv = (await teacher.get(`/api/exams/${examId}/results/csv`)).text;
    expect(csv).toContain(',要確認,支援');
    expect(csv).toContain('正解しなかった実行 10回');

    const grades = (await teacher.get(`/api/courses/${courseId}/grades`)).body;
    expect(grades.students.map((s: { checkCount: number; supportCount: number }) => [s.checkCount, s.supportCount])).toEqual([
      [1, 0],
      [0, 0],
      [0, 1],
      [0, 0],
    ]);
    expect(kindsOf(grades.students[0].cells[0])).toEqual(['EXTERNAL_PASTE', 'PASTE_AFTER_LEAVE']);
    const record = (await teacher.get(`/api/courses/${courseId}/students/${stuck.userId}/record`)).body;
    expect(kindsOf(record.items[0].cell)).toEqual(['LOW_SCORE', 'STUCK']);

    // The student never learns of it.
    const list = (await pasted.client.get('/api/student/exams')).text;
    for (const text of [JSON.stringify(result), list]) {
      expect(text.includes('EXTERNAL_PASTE') || text.includes('signals')).toBe(false);
    }

    // The latest attempt is the one marked.
    await take(pasted.client, RIGHT, 400, []);
    const again = (await teacher.get(`/api/exams/${examId}/results`)).body.students[0];
    expect(again.attemptCount).toBe(2);
    expect(kindsOf(again)).toEqual([]);
  });

  it('is looked into per mark, by an editor, and comes back for another task', async () => {
    const { teacher, stuck, courseId, examId, taskId } = await setup();
    await stuck.client.post(`/api/student/exams/${examId}/attempts`);
    await stuck.client.put(`/api/student/tasks/${taskId}/draft`, { ...draftBody(WRONG), keystrokeCount: 400 });
    const result = await submitAndGrade(stuck.client, examId);
    const row = async () =>
      (await teacher.get(`/api/exams/${examId}/results`)).body.students.find((s: { id: string }) => s.id === stuck.userId);
    const { gradedAttemptId: attemptId } = await row();
    const url = `/api/exams/${examId}/students/${stuck.userId}/signal-review`;
    const counts = async () => (await teacher.get(`/api/courses/${courseId}/grades`)).body.students[2].supportCount;
    expect(await counts()).toBe(1);

    expect((await teacher.put(url, { attemptId, add: ['LOW_SCORE:'], note: ' 面談した ' })).status).toBe(200);
    expect((await row()).signals.map((s: { reviewed: boolean }) => s.reviewed)).toEqual([true]);
    expect((await row()).signalReview).toMatchObject({ note: '面談した' });
    expect(await counts()).toBe(0);
    expect((await teacher.get(`/api/exams/${examId}/results/csv`)).text).toContain('得点が低い：0 / 10点,面談した');
    // Neither a mark nor the note reaches the student or the history's text.
    expect(JSON.stringify([result, (await stuck.client.get(`/api/student/exams/${examId}/result`)).body])).not.toContain('面談');
    const logs = (await teacher.get(`/api/admin/audit-logs?examId=${examId}`)).text;
    expect(logs).toContain('確認済みにした：得点が低い / メモを変更');
    expect(logs).not.toContain('面談した');

    // Taking all of it back leaves nothing behind.
    expect((await teacher.put(url, { attemptId, remove: ['LOW_SCORE:'] })).status).toBe(200);
    expect((await row()).signalReview.note).toBe('面談した');
    expect((await teacher.put(url, { attemptId, note: '' })).status).toBe(200);
    expect((await row()).signalReview).toBe(null);

    expect((await teacher.put(url, { attemptId, add: ['NOPE:'] })).status).toBe(400);
    expect((await teacher.put(url, { attemptId: 'nope', add: [] })).status).toBe(404);
    // An exam's marks belong to an attempt.
    expect((await teacher.put(url, { attemptId: null, add: [] })).status).toBe(404);
    expect((await stuck.client.put(url, { attemptId, add: [] })).status).toBe(403);
    const other = await signup('t002');
    await teacher.post('/api/admin/promote-to-teacher', { targetStudentNumber: 't002' });
    expect((await other.client.put(url, { attemptId, add: [] })).status).toBe(403);
  });

  it('marks practice sets too', async () => {
    const { teacher, stuck, typed, courseId } = await setup();
    const set = await createExam(teacher, { title: '練習', mode: 'PRACTICE', courseId, tasks: [{}, {}] });
    const submit = (client: Client, task: number, stdout: string) =>
      client.post(`/api/student/practice/tasks/${set.tasks[task]!.id}/submit`, {
        code: 'x'.repeat(100),
        compileFailed: false,
        outcomes: set.tasks[task]!.testCaseIds.map((testCaseId) => ({ testCaseId, stage: 'success', stdout })),
      });
    for (let i = 0; i < 3; i++) await submit(stuck.client, 0, 'x');
    // Only ran it, never submitted.
    await typed.client.post(`/api/student/practice/tasks/${set.tasks[1]!.id}/activity`, {
      events: Array.from({ length: 10 }, () => ({ type: 'RUN', ago: 0, status: 'WA' })),
    });
    const rows = async () => (await teacher.get(`/api/exams/${set.examId}/practice-stats`)).body.students;
    expect((await rows()).map(kindsOf)).toEqual([[], ['STUCK'], ['STUCK'], []]);

    const url = `/api/exams/${set.examId}/students/${stuck.userId}/signal-review`;
    expect((await teacher.put(url, { attemptId: null, add: [`STUCK:${set.tasks[0]!.id}`] })).status).toBe(200);
    expect((await rows())[2].signals[0].reviewed).toBe(true);
    const grades = async () => (await teacher.get(`/api/courses/${courseId}/grades`)).body.students;
    expect((await grades()).map((s: { supportCount: number }) => s.supportCount)).toEqual([0, 1, 0, 0]);
    for (let i = 0; i < 3; i++) await submit(stuck.client, 1, 'x');
    expect((await rows())[2].signals[0].reviewed).toBe(false);
    expect((await teacher.get(`/api/exams/${set.examId}/practice-stats/csv`)).text).toContain('取り組んだが解けていない：問2（正解しなかった実行 10回）');
  });
});
