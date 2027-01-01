import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  createExam, fakeJudge, fakeProgram, one, regradeAndWait, resetDb, signup, signupTeacher, startServer, stopServer, submitAndGrade, draftBody,
} from './helpers.ts';

// Input and expected files of test cases (shared/taskFiles.js) through
// the routes: saving, what a student sees, grading and the teacher's pages.

before(startServer);
after(stopServer);
beforeEach(resetDb);

const SECRET = '非公開のファイルの正解';
const file = (name: string, content: string) => ({ name, content });

async function setup(mode: 'EXAM' | 'PRACTICE' = 'EXAM') {
  const { client: teacher } = await signupTeacher();
  const { client: student, userId: studentId } = await signup('s001');
  const exam = await createExam(teacher, { mode, tasks: [{ language: 'JAVA', cases: [['', 'ok', true], ['', 'ok', false]] }] });
  const [task] = exam.tasks;
  const [sample, hidden] = task!.testCaseIds;
  const save = (id: string, body: object) => teacher.patch(`/api/test-cases/${id}`, body);
  expect((await save(sample!, { files: [file('in.txt', 'a\r\nb')], expectedFiles: [file('out.txt', 'A')] })).body.testCase).toMatchObject({
    files: [file('in.txt', 'a\nb')], expectedFiles: [file('out.txt', 'A')],
  });
  expect((await save(hidden!, { files: [file('in.txt', 'z')], expectedFiles: [file('out.txt', SECRET)] })).status).toBe(200);
  return { teacher, student, studentId, save, sample: sample!, hidden: hidden!, taskId: task!.id as string, examId: exam.examId as string };
}

const wrote = (content: string) => fakeProgram({ out: 'ok', files: { 'out.txt': content } });

describe('files of a test case', () => {
  it('bad ones are refused, and a change made meanwhile is not undone', async () => {
    const { save, sample } = await setup();
    expect((await save(sample, { files: [file('../a', '')] })).status).toBe(400);
    expect((await save(sample, { files: [file('a', ''), file('a', '')] })).body.error).toContain('同じ名前');
    expect((await save(sample, { files: [], expected: { files: [file('in.txt', 'a\nb')] } })).status).toBe(200);
    const again = await save(sample, { files: [file('b', '')], expected: { files: [file('in.txt', 'a\nb')] } });
    expect(again.status).toBe(409);
    expect(again.body.conflict.fields[0]).toMatchObject({ name: 'files', label: '入力ファイル', current: [] });
  });

  it('count toward the size of the inputs the judge accepts', async () => {
    const { teacher, taskId } = await setup();
    const big = Array.from({ length: 5 }, (_, i) => file(`${i}`, 'x'.repeat(60_000)));
    const cases = (n: number) => ({ cases: Array.from({ length: n }, () => ({ input: '', expectedOutput: '1', files: big })) });
    expect((await teacher.post(`/api/tasks/${taskId}/test-cases/bulk`, cases(4))).status).toBe(201);
    expect((await teacher.post(`/api/tasks/${taskId}/test-cases/bulk`, cases(2))).status).toBe(400);
  });

  it('a student gets the input files, of a hidden expected one only the name', async () => {
    for (const mode of ['EXAM', 'PRACTICE'] as const) {
      await resetDb();
      const { student, examId, taskId } = await setup(mode);
      if (mode === 'EXAM') await student.post(`/api/student/exams/${examId}/attempts`);
      const res = await student.get(mode === 'EXAM' ? `/api/student/tasks/${taskId}` : `/api/student/practice/tasks/${taskId}`);
      expect(res.body.task.testCases).toMatchObject([
        { files: [file('in.txt', 'a\nb')], expectedFiles: [file('out.txt', 'A')] },
        { files: [file('in.txt', 'z')], expectedFiles: [{ name: 'out.txt' }] },
      ]);
      expect(res.text).not.toContain(SECRET);
    }
  });

  it("the student's page notices a corrected sample file as a changed statement", async () => {
    const { student, save, sample, hidden, examId, taskId } = await setup();
    await student.post(`/api/student/exams/${examId}/attempts`);
    const seen = (await student.get(`/api/student/tasks/${taskId}`)).body.statementVersion;
    const live = async () => (await student.get(`/api/student/exams/${examId}/live`)).body.statementVersions[taskId];
    expect(await live()).toBe(seen);
    await save(hidden, { files: [] });
    expect(await live()).toBe(seen);
    await save(sample, { files: [file('in.txt', 'c')] });
    expect(await live()).not.toBe(seen);
  });

  it('are graded, marked for a regrade when they change, and shown to both sides', async () => {
    const { teacher, student, studentId, save, sample, hidden, examId, taskId } = await setup();
    await student.post(`/api/student/exams/${examId}/attempts`);

    // 実行: judged from what the browser read back.
    const outcome = (testCaseId: string, content: string | null) => ({ testCaseId, stage: 'success', stdout: 'ok', files: [{ name: 'out.txt', content }] });
    const preview = await student.post(`/api/student/tasks/${taskId}/run`, { compileFailed: false, outcomes: [outcome(sample, 'A'), outcome(hidden, 'x')] });
    expect(preview.body.verdict.results.map((r: { status: string }) => r.status)).toEqual(['AC', 'WA']);
    expect(preview.text).not.toContain(SECRET);

    await student.put(`/api/student/tasks/${taskId}/draft`, draftBody(wrote('A')));
    await submitAndGrade(student, examId);
    expect(fakeJudge.runs.at(-1)!.tests[0]).toMatchObject({ files: [file('in.txt', 'a\nb')], collect: ['out.txt'] });
    expect(JSON.stringify(fakeJudge.runs)).not.toContain(SECRET);
    expect((await one('submissions', { studentId })).results).toMatchObject([{ status: 'AC' }, { status: 'WA', files: [{ name: 'out.txt', content: 'A', ok: false }] }]);

    const failures = (await teacher.get(`/api/exams/${examId}/tasks/${taskId}/failures`)).body.testCases[1];
    expect(failures).toMatchObject({
      input: '【ファイル in.txt】\nz', expectedOutput: `ok\n【ファイル out.txt】\n${SECRET}`, wrongOutputs: [{ output: 'ok\n【ファイル out.txt】\nA', count: 1 }],
    });
    await teacher.patch(`/api/exams/${examId}`, { resultsReleased: true });
    const result = await student.get(`/api/student/exams/${examId}/result/tasks/${taskId}`);
    expect(result.body.testCases[0].actualOutput).toBe('ok\n【ファイル out.txt】\nA');
    expect(result.body.testCases[1]).toMatchObject({ input: null, hint: 'ファイル「out.txt」の内容が違います。' });
    expect(result.text).not.toContain(SECRET);

    const stale = async () => (await teacher.get(`/api/tasks/${taskId}/usage`)).body.stale;
    expect(await stale()).toBe(0);
    await save(hidden, { expectedFiles: [file('out.txt', 'A')] });
    expect(await stale()).toBe(1);
    await regradeAndWait(teacher, `/api/tasks/${taskId}/regrade`, examId);
    expect((await one('submissions', { studentId })).overallStatus).toBe('AC');
  });

  it('the check before publishing: a verification holds only for the same files, and only Java and Python have any', async () => {
    const { teacher, save, hidden, examId, taskId } = await setup();
    await teacher.put(`/api/tasks/${taskId}/solutions/JAVA`, { code: 'x', expectedCode: '' });
    const messages = async () => (await teacher.get(`/api/exams/${examId}/publish-check`)).text;
    const report = async (change: object = {}) => {
      const { task } = (await teacher.get(`/api/tasks/${taskId}`)).body;
      await teacher.post(`/api/tasks/${taskId}/solution-check-result`, {
        code: 'x', comparisonMode: task.comparisonMode, floatTolerance: task.floatTolerance,
        cases: task.testCases.map((tc: object) => ({ ...tc, passed: true, ...change })),
      });
    };
    await report({ files: [] });
    expect(await messages()).toContain('検証していない');
    await report();
    expect(await messages()).not.toContain('検証していない');
    await save(hidden, { files: [] });
    expect(await messages()).toContain('検証していない');
    expect(await messages()).not.toContain('Java と Python の問題だけ');
    await teacher.patch(`/api/tasks/${taskId}`, { language: 'JS' });
    expect(await messages()).toContain('Java と Python の問題だけ');
  });
});
