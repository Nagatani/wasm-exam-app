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
});
