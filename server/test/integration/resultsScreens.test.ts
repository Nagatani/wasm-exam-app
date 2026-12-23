import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  createExam,
  draftBody,
  fakeProgram,
  one,
  outcomes,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
} from './helpers.ts';

// What the teacher's 成績 and 演習の状況 screens and their CSVs show.

before(startServer);
after(stopServer);
beforeEach(resetDb);

const RIGHT = fakeProgram({ out: ['3', '30'] });
const HALF = fakeProgram({ out: ['3', '0'] });

type Row = { studentNumber: string; [key: string]: unknown };
const byNumber = (students: Row[]) => Object.fromEntries(students.map((s) => [s.studentNumber, s]));

// CSV text → one object per row, keyed by the header.
function parseCsv(text: string): Record<string, string>[] {
  const [header, ...rows] = text
    .slice(1)
    .trim()
    .split('\r\n')
    .map((l) => l.split(','));
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

describe('exam results', () => {
  it('tells who has not started, is answering and has submitted, and how far they are', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: a } = await signup('s001');
    const { client: b } = await signup('s002');
    await signup('s003');
    const exam = await createExam(teacher, { tasks: [{ points: 10 }, { points: 5 }] });
    await a.post(`/api/student/exams/${exam.examId}/attempts`);
    await a.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(HALF));
    await submitAndGrade(a, exam.examId);
    await b.post(`/api/student/exams/${exam.examId}/attempts`);
    await b.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody('// secret draft'));

    const res = await teacher.get(`/api/exams/${exam.examId}/results`);
    const rows = byNumber(res.body.students);
    expect(rows.s001).toMatchObject({ state: 'SUBMITTED', inProgress: null, enrolled: true });
    expect(rows.s002).toMatchObject({ state: 'IN_PROGRESS', lastSubmittedAt: null });
    expect(rows.s002.inProgress).toMatchObject({ attemptNumber: 1, draftedTasks: 1 });
    const p = rows.s002.inProgress as { startedAt: string; deadline: string; lastSavedAt: string };
    expect(Date.parse(p.deadline) > Date.parse(p.startedAt)).toBe(true);
    expect(Date.parse(p.lastSavedAt) >= Date.parse(p.startedAt)).toBe(true);
    // The code being written isn't shown.
    expect(res.text.includes('secret draft')).toBe(false);
    expect(rows.s003).toMatchObject({ state: 'NOT_STARTED', inProgress: null });

    // The first test case was passed, the second one not.
    expect(
      res.body.tasks[0].testCases.map((t: { passed: number; judged: number }) => [t.passed, t.judged]),
    ).toEqual([
      [1, 1],
      [0, 1],
    ]);
    expect(res.body.tasks[1].testCases[0].judged).toBe(0);
  });

  it('the CSV tells a zero from an exam never taken', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: a } = await signup('s001');
    await signup('s002');
    const exam = await createExam(teacher, { tasks: [{ title: '和', points: 10 }, { title: '積', points: 5 }] });
    await a.post(`/api/student/exams/${exam.examId}/attempts`);
    await a.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(HALF));
    await submitAndGrade(a, exam.examId);
    const [first, second] = parseCsv((await teacher.get(`/api/exams/${exam.examId}/results/csv`)).text);
    expect(first).toMatchObject({
      合計点: '0',
      満点: '15',
      受験状況: '提出済み',
      '和（判定）': 'WA',
      '積（判定）': '未提出',
      履修: '履修中',
    });
    expect(second).toMatchObject({ 合計点: '0', 受験状況: '未受験', '和（判定）': '' });
  });

  it('a student taken off the course keeps a marked row, outside the figures', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: a, userId } = await signup('s001');
    await signup('s002');
    const course = (await teacher.post('/api/courses', { name: '演習クラス' })).body.course;
    await teacher.post(`/api/courses/${course.id}/enrollments`, { studentNumbers: ['s001', 's002'] });
    const exam = await createExam(teacher);
    await teacher.patch(`/api/exams/${exam.examId}`, { courseId: course.id });
    await a.post(`/api/student/exams/${exam.examId}/attempts`);
    await a.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(RIGHT));
    await submitAndGrade(a, exam.examId);
    await teacher.delete(`/api/courses/${course.id}/enrollments/${userId}`);
    // s003 was never enrolled and has no record: not listed at all.
    await signup('s003');

    const { students, tasks } = (await teacher.get(`/api/exams/${exam.examId}/results`)).body;
    expect(students.map((s: Row) => [s.studentNumber, s.enrolled])).toEqual([
      ['s002', true],
      ['s001', false],
    ]);
    expect(tasks[0].testCases[0].judged).toBe(0);
  });

  it('marks commented submissions and lists the comments used, for editors', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: a, userId } = await signup('s001');
    const exam = await createExam(teacher);
    await a.post(`/api/student/exams/${exam.examId}/attempts`);
    await a.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(HALF));
    await submitAndGrade(a, exam.examId);
    const url = `/api/exams/${exam.examId}`;
    const cell = async () => (await teacher.get(`${url}/results`)).body.students[0].results[0].hasFeedback;
    expect(await cell()).toBe(false);
    const { id } = await one('submissions', { studentId: userId });
    await teacher.put(`${url}/submissions/${id}/feedback`, { comment: '境界値を確認' });
    expect(await cell()).toBe(true);
    expect((await teacher.get(`${url}/feedback-comments`)).body.comments).toEqual([
      { taskId: exam.tasks[0].id, comment: '境界値を確認', count: 1 },
    ]);
    expect((await a.get(`${url}/feedback-comments`)).status).toBe(403);
  });
});

describe('practice stats', () => {
  it('counts tries up to the first AC, and offers the per-test results and a CSV', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: a, userId } = await signup('s001');
    await signup('s002');
    const set = await createExam(teacher, { mode: 'PRACTICE', tasks: [{ title: '和' }] });
    const other = await createExam(teacher, { mode: 'PRACTICE' });
    const t = set.tasks[0];
    for (const out of ['wrong', ['3', '30'], ['3', '30']]) {
      await a.post(`/api/student/practice/tasks/${t.id}/submit`, {
        code: 'x',
        compileFailed: false,
        outcomes: outcomes(t.testCaseIds, out),
      });
    }
    const url = `/api/exams/${set.examId}/practice-stats`;
    const stats = (await teacher.get(url)).body;
    expect(stats.students[0].tasks[0]).toMatchObject({ submissionCount: 3, attemptsToSolve: 2 });
    expect(stats.students[1].tasks[0].attemptsToSolve).toBe(null);

    const history = (await teacher.get(`${url}/students/${userId}/tasks/${t.id}`)).body.submissions;
    const detail = await teacher.get(`${url}/submissions/${history[2].id}`);
    expect(detail.body.results.map((r: { status: string }) => r.status)).toEqual(['WA', 'WA']);
    expect(detail.body.testCases.length).toBe(2);
    // Not through another set's address, and not for students.
    expect((await teacher.get(`/api/exams/${other.examId}/practice-stats/submissions/${history[2].id}`)).status).toBe(404);
    expect((await a.get(`${url}/submissions/${history[2].id}`)).status).toBe(403);

    const [first, second] = parseCsv((await teacher.get(`${url}/csv`)).text);
    expect(first).toMatchObject({ 正解した問題数: '1', 提出回数: '3', '和（状況）': '正解', '和（正解までの回数）': '2' });
    expect(second).toMatchObject({ '和（状況）': '未着手', 最終提出日時: '' });
  });
});
