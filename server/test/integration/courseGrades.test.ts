import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  Client,
  createExam,
  draftBody,
  fakeJudge,
  fakeProgram,
  one,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
  update,
  waitForGradingIdle,
} from './helpers.ts';

before(startServer);
after(stopServer);
beforeEach(resetDb);

const RIGHT = fakeProgram({ out: ['3', '30'] });
const WRONG = fakeProgram({ out: ['x', 'x'] });

async function take(student: Client, exam: { examId: string; tasks: { id: string }[] }, code: string) {
  await student.post(`/api/student/exams/${exam.examId}/attempts`);
  await student.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(code));
  return submitAndGrade(student, exam.examId);
}

async function setup() {
  const { client: teacher } = await signupTeacher();
  const a = await signup('s001');
  const b = await signup('s002');
  const left = await signup('s003');
  const gone = await signup('s004');
  const courseId: string = (await teacher.post('/api/courses', { name: '演習A', term: '2026' })).body.course.id;
  const other: string = (await teacher.post('/api/courses', { name: '演習B' })).body.course.id;
  await teacher.post(`/api/courses/${courseId}/enrollments`, { studentNumbers: ['s001', 's002', 's003', 's004'] });
  const exam = await createExam(teacher, { title: '第1回', courseId, maxAttempts: null, tasks: [{ points: 10 }, { points: 10 }] });
  const practice = await createExam(teacher, { title: '練習', mode: 'PRACTICE', courseId, tasks: [{}, {}] });
  return { teacher, a, b, left, gone, courseId, other, exam, practice };
}

const setupPractice = (teacher: Client, courseId: string) =>
  createExam(teacher, { title: '練習2', mode: 'PRACTICE', courseId, tasks: [{}] });

const practise = (student: Client, task: { id: string; testCaseIds: string[] }, stdout: string[]) =>
  student.post(`/api/student/practice/tasks/${task.id}/submit`, {
    code: 'x',
    compileFailed: false,
    outcomes: task.testCaseIds.map((testCaseId, i) => ({ testCaseId, stage: 'success', stdout: stdout[i] })),
  });

describe('成績一覧 of a course', () => {
  it('lists the latest score and the solved tasks, former students last and out of the averages', async () => {
    const { teacher, a, b, left, gone, courseId, other, exam, practice } = await setup();
    await take(a.client, exam, RIGHT);
    await take(a.client, exam, WRONG); // the latest one counts, not the best
    await take(b.client, exam, RIGHT);
    await take(left.client, exam, RIGHT);
    await practise(a.client, practice.tasks[0], ['3', '30']);
    await practise(a.client, practice.tasks[1], ['0', '0']);
    await teacher.delete(`/api/courses/${courseId}/enrollments/${left.userId}`);
    await update('users', { id: gone.userId }, { disabledAt: new Date() });
    // None of these belong to the term's grades.
    await createExam(teacher, { title: '下書き', courseId, publish: false });
    await createExam(teacher, { title: '別クラス', courseId: other });
    await createExam(teacher, { title: '共通' });
    const trial = await createExam(teacher, { title: 'お試し', courseId });
    await teacher.patch(`/api/exams/${trial.examId}`, { isTrial: true });

    const { body } = await teacher.get(`/api/courses/${courseId}/grades`);
    expect(body.course).toMatchObject({ name: '演習A', term: '2026', archived: false });
    expect(body.items.map((i: any) => i.title)).toEqual(['第1回', '練習']);
    expect(body.items[0]).toMatchObject({ totalPoints: 20, taskCount: 2, averageRate: 25 }); // 0/20 and 10/20
    expect(body.items[1]).toMatchObject({ taskCount: 2, averageRate: 25 }); // 1/2 and 0/2
    expect(body.students.map((s: any) => [s.studentNumber, s.enrolled, s.missingCount])).toEqual([
      ['s001', true, 0],
      ['s002', true, 1],
      ['s003', false, 1],
    ]);
    const [first, second] = body.students;
    expect(first.cells[0]).toMatchObject({ state: 'SUBMITTED', score: 0, submissionCount: 2 });
    expect(first.cells[1]).toMatchObject({ state: 'SUBMITTED', solved: 1, submissionCount: 2 });
    expect(second.cells[1]).toMatchObject({ state: 'NOT_STARTED', solved: 0 });
  });

  it('counts a disabled account only where it has records', async () => {
    const { teacher, a, gone, courseId, exam } = await setup();
    await take(a.client, exam, RIGHT);
    await take(gone.client, exam, WRONG);
    await update('users', { id: gone.userId }, { disabledAt: new Date() });
    const { body } = await teacher.get(`/api/courses/${courseId}/grades`);
    const row = body.students.find((s: any) => s.studentNumber === 's004');
    expect(row).toMatchObject({ enrolled: true, disabled: true, missingCount: 0 });
    expect(body.items[0].averageRate).toBe(25); // 10/20 and their 0/20
    // Of s001–s003 only: the practice set was never theirs to do.
    await practise(a.client, (await setupPractice(teacher, courseId)).tasks[0], ['3', '30']);
    const after = (await teacher.get(`/api/courses/${courseId}/grades`)).body;
    expect(after.items.at(-1).averageRate).toBe(33.3);
  });

  it('keeps an exam made private after it was taken, and does not count one that has not opened', async () => {
    const { teacher, a, courseId, exam } = await setup();
    await take(a.client, exam, RIGHT);
    await teacher.patch(`/api/exams/${exam.examId}`, { status: 'DRAFT' });
    await createExam(teacher, { title: '来週', courseId, opensAt: new Date(Date.now() + 7 * 86_400_000).toISOString() });
    const { body } = await teacher.get(`/api/courses/${courseId}/grades`);
    expect(body.items.map((i: any) => [i.title, i.published, i.notYetOpen])).toEqual([
      ['第1回', false, false],
      ['練習', true, false],
      ['来週', true, true],
    ]);
    expect(body.students[0].missingCount).toBe(1); // the practice set only
  });

  it('exports a CSV that tells 0 points, never taken and being graded apart', async () => {
    const { teacher, a, b, gone, courseId, exam } = await setup();
    await take(a.client, exam, WRONG);
    fakeJudge.down = true;
    await b.client.post(`/api/student/exams/${exam.examId}/attempts`);
    await b.client.post(`/api/student/exams/${exam.examId}/submit`);
    const res = await teacher.get(`/api/courses/${courseId}/grades/csv`);
    fakeJudge.down = false;
    await waitForGradingIdle();
    expect(res.headers.get('content-disposition')).toContain(encodeURIComponent('演習A-成績一覧.csv'));
    expect(res.text.startsWith('\uFEFF')).toBe(true);
    const lines = res.text.slice(1).split('\r\n').map((l) => l.split(','));
    expect(lines[0]).toEqual([
      '学籍番号', '氏名', '履修', '未提出の数',
      '第1回（得点）', '第1回（満点）', '第1回（得点率・%）', '第1回（状況）',
      '練習（正解数）', '練習（問題数）', '練習（提出回数）',
      '要確認の試験・演習の数', '支援の試験・演習の数',
    ]);
    const cells = Object.fromEntries(lines.slice(1).map((l) => [l[0], l.slice(4, 8)]));
    expect(cells.s001).toEqual(['0', '20', '0', '提出済み']);
    expect(['採点中', '提出済み']).toContain(cells.s002[3]);
    expect(cells.s004).toEqual(['0', '20', '0', '未受験']);
    expect(gone.userId).toBeTruthy();
  });

  it('opens one student: every attempt, the comments and each practice task', async () => {
    const { teacher, a, b, courseId, other, exam, practice } = await setup();
    await take(a.client, exam, WRONG);
    await take(a.client, exam, RIGHT);
    await practise(a.client, practice.tasks[1], ['3', '30']);
    const detail = (await teacher.get(`/api/exams/${exam.examId}/students/${a.userId}/submission-detail`)).body;
    await teacher.put(`/api/exams/${exam.examId}/submissions/${detail.tasks[0].submissionId}/feedback`, { comment: '良いです' });

    const { body } = await teacher.get(`/api/courses/${courseId}/students/${a.userId}/record`);
    expect(body.student).toMatchObject({ studentNumber: 's001', missingCount: 0 });
    expect(body.items[0].attempts.map((x: any) => x.score)).toEqual([0, 10]);
    expect(body.items[0].comments).toEqual([{ attemptNumber: 2, taskOrder: 0, taskTitle: '問題1', comment: '良いです' }]);
    expect(body.items[1].tasks.map((t: any) => [t.solved, t.submissionCount])).toEqual([[false, 0], [true, 1]]);
    expect((await teacher.get(`/api/courses/${other}/students/${a.userId}/record`)).status).toBe(404);

    // Teachers only, and an empty course is no error.
    for (const path of ['grades', 'grades/csv', `students/${a.userId}/record`]) {
      expect((await b.client.get(`/api/courses/${courseId}/${path}`)).status).toBe(403);
    }
    expect((await teacher.get(`/api/courses/${other}/grades`)).body).toMatchObject({ items: [], students: [] });
    expect((await teacher.get('/api/courses/nope/grades')).status).toBe(404);
  });

  it('says what may still change the scores', async () => {
    const { teacher, a, b, courseId, exam, practice } = await setup();
    const counts = async () =>
      (await teacher.get(`/api/courses/${courseId}/grades`)).body.items.map((i: any) => [i.staleCount, i.pendingClaims, i.gradingCount]);
    await take(a.client, exam, RIGHT);
    await practise(a.client, practice.tasks[0], ['3', '30']);
    expect(await counts()).toEqual([[0, 0, 0], [0, 0, 0]]);

    // Settings changed after grading, a claim nobody decided, one being graded.
    for (const id of [exam.tasks[0].id, practice.tasks[0].id]) await teacher.patch(`/api/tasks/${id}`, { points: 7 });
    const claim = await a.client.post(`/api/student/exams/${exam.examId}/code-claims`, {
      attemptId: (await one('exam_attempts', { studentId: a.userId })).id, taskId: exam.tasks[0].id, code: 'late', note: '', savedAt: new Date().toISOString(),
    });
    expect(claim.status).toBeLessThan(300);
    fakeJudge.down = true;
    await b.client.post(`/api/student/exams/${exam.examId}/attempts`);
    await b.client.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(RIGHT));
    await b.client.post(`/api/student/exams/${exam.examId}/submit`);
    expect(await counts()).toEqual([[1, 1, 1], [1, 0, 0]]);
    fakeJudge.down = false;
    await waitForGradingIdle();
  });
});
