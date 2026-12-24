import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  count,
  createExam,
  one,
  outcomes,
  resetDb,
  signup,
  signupTeacher,
  sql,
  startServer,
  stopServer,
  type Client,
} from './helpers.ts';

// The students' practice support: the 新着 mark (exams.publishedAt), the
// 復習リスト of tasks tried but never solved, and the private per-task note.

before(startServer);
after(stopServer);
beforeEach(resetDb);

// DEFAULT_CASES: 1 2 → 3 (sample), 10 20 → 30 (hidden).
async function submit(student: Client, task: { id: string; testCaseIds: string[] }, stdout: string | string[]) {
  const res = await student.post(`/api/student/practice/tasks/${task.id}/submit`, {
    code: `print(${JSON.stringify(stdout)})`,
    compileFailed: false,
    outcomes: outcomes(task.testCaseIds, stdout),
  });
  expect(res.status).toBe(201);
}

describe('publishedAt and the 新着 mark', () => {
  it('is set when an exam is published and marks it new until the student starts', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const draft = await createExam(teacher, { publish: false });
    expect((await one('exams', { id: draft.examId })).publishedAt).toBe(null);
    await teacher.patch(`/api/exams/${draft.examId}`, { status: 'PUBLISHED' });
    expect((await one('exams', { id: draft.examId })).publishedAt).toBeInstanceOf(Date);

    let [exam] = (await student.get('/api/student/exams')).body.exams;
    expect(exam.isNew).toBe(true);
    expect((await student.post(`/api/student/exams/${draft.examId}/attempts`)).status).toBe(201);
    [exam] = (await student.get('/api/student/exams')).body.exams;
    expect(exam.isNew).toBe(false);
  });

  it('is not new once published long ago, and a practice set stops being new after a submit', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const old = await createExam(teacher, { mode: 'PRACTICE', title: '古い演習' });
    await sql`UPDATE exams SET "publishedAt" = now() - interval '30 days' WHERE id = ${old.examId}`;
    const fresh = await createExam(teacher, { mode: 'PRACTICE', title: '新しい演習' });

    const byTitle = async () =>
      Object.fromEntries(
        ((await student.get('/api/student/practice/exams')).body.exams as { title: string; isNew: boolean }[]).map(
          (e) => [e.title, e.isNew],
        ),
      );
    expect(await byTitle()).toEqual({ 古い演習: false, 新しい演習: true });
    await submit(student, fresh.tasks[0], '0');
    expect(await byTitle()).toEqual({ 古い演習: false, 新しい演習: false });
  });

  it('keeps the first publish time when other fields change', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher);
    await sql`UPDATE exams SET "publishedAt" = '2026-01-01' WHERE id = ${exam.examId}`;
    await teacher.patch(`/api/exams/${exam.examId}`, { title: '改題' });
    expect((await one('exams', { id: exam.examId })).publishedAt!.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('復習リスト', () => {
  it('lists the tasks tried but never solved, latest first', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const set = await createExam(teacher, {
      mode: 'PRACTICE',
      title: '演習A',
      tasks: [{ title: '一問目' }, { title: '二問目' }, { title: '三問目' }],
    });
    await submit(student, set.tasks[0], '0'); // WA
    await submit(student, set.tasks[1], '0'); // WA
    await submit(student, set.tasks[1], ['3', '30']); // then AC
    await submit(student, set.tasks[2], '0'); // WA, latest

    const { tasks } = (await student.get('/api/student/practice/review')).body;
    expect(tasks.map((t: { taskTitle: string }) => t.taskTitle)).toEqual(['三問目', '一問目']);
    expect(tasks[0]).toMatchObject({ examTitle: '演習A', lastStatus: 'WA', submissionCount: 1 });

    // Another student has an empty list.
    const { client: other } = await signup('s002');
    expect((await other.get('/api/student/practice/review')).body.tasks).toEqual([]);
  });
});

describe('practice notes', () => {
  it('are saved per student and task, private, and removed when emptied', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { client: other } = await signup('s002');
    const set = await createExam(teacher, { mode: 'PRACTICE' });
    const url = `/api/student/practice/tasks/${set.tasks[0].id}/note`;

    expect((await student.get(url)).body).toEqual({ note: '', updatedAt: null });
    const saved = await student.put(url, { note: 'ループの終わりで迷った' });
    expect(saved.status).toBe(200);
    expect(saved.body.note).toBe('ループの終わりで迷った');
    expect((await student.get(url)).body.note).toBe('ループの終わりで迷った');
    expect((await other.get(url)).body.note).toBe('');

    expect((await student.put(url, { note: '  ' })).body.note).toBe('');
    expect(await count('practice_notes')).toBe(0);
  });

  it('404s for a task that isn\'t a visible practice task', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const exam = await createExam(teacher); // EXAM, not PRACTICE
    expect((await student.get(`/api/student/practice/tasks/${exam.tasks[0].id}/note`)).status).toBe(404);
    expect((await student.put(`/api/student/practice/tasks/${exam.tasks[0].id}/note`, { note: 'x' })).status).toBe(404);
  });
});

describe('a submission judged with settings changed meanwhile', () => {
  it('needs regrading although it was stored after the change', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { examId, tasks } = await createExam(teacher, { mode: 'PRACTICE' });
    await submit(student, tasks[0]!, ['3', '30']);
    const stale = async () => (await teacher.get(`/api/exams/${examId}/practice-stats`)).body.tasks[0].staleCount;
    expect(await stale()).toBe(0);
    // Read before the change below, stored after it.
    await sql`UPDATE practice_submissions SET "gradedAt" = now() - interval '1 minute', "submittedAt" = now() + interval '1 minute'`;
    await teacher.patch(`/api/tasks/${tasks[0]!.id}`, { comparisonMode: 'IGNORE_CASE' });
    expect(await stale()).toBe(1);
  });
});
