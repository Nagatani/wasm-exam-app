import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  createExam,
  draftBody,
  fakeProgram,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
  type Client,
} from './helpers.ts';

// Releasing an exam's results: the student's per-task detail
// (resultsReleased), the model solution (solutionsReleased, only once no
// attempt is left) and the teacher's comment on a submission.

before(startServer);
after(stopServer);
beforeEach(resetDb);

const HIDDEN_EXPECTED = 'HIDDEN_EXPECTED_7f3a';
const SOLUTION_MARKER = 'SOLUTION_MARKER_91c2';

async function setup(opts: { maxAttempts?: number | null } = {}) {
  const { client: teacher } = await signupTeacher();
  const { client: student } = await signup('s001');
  const exam = await createExam(teacher, {
    maxAttempts: opts.maxAttempts === undefined ? 1 : opts.maxAttempts,
    tasks: [{ cases: [['1 2', '3', true], ['secret in', HIDDEN_EXPECTED, false]] }],
  });
  const taskId = exam.tasks[0].id;
  expect(
    (await teacher.put(`/api/tasks/${taskId}/solutions/JS`, { code: `console.log(3) // ${SOLUTION_MARKER}` })).status,
  ).toBe(200);
  return { teacher, student, examId: exam.examId, taskId };
}

// Both test cases print what's expected → AC, so the hidden test's actual
// output *is* its expected output: it must not reach the student.
async function takeAc(student: Client, examId: string, taskId: string) {
  expect([200, 201]).toContain((await student.post(`/api/student/exams/${examId}/attempts`)).status);
  const code = fakeProgram({ out: ['3', HIDDEN_EXPECTED] });
  expect((await student.put(`/api/student/tasks/${taskId}/draft`, draftBody(code))).status).toBe(200);
  return submitAndGrade(student, examId);
}

describe('student result detail', () => {
  it('is 403 until the teacher releases it, then shows the detail without hidden outputs', async () => {
    const { teacher, student, examId, taskId } = await setup();
    const result = await takeAc(student, examId, taskId);
    expect(result.resultsReleased).toBe(false);
    const url = `/api/student/exams/${examId}/result/tasks/${taskId}`;
    expect((await student.get(url)).status).toBe(403);

    expect((await teacher.patch(`/api/exams/${examId}`, { resultsReleased: true })).status).toBe(200);
    expect((await student.get(`/api/student/exams/${examId}/result`)).body.resultsReleased).toBe(true);
    const res = await student.get(url);
    expect(res.status).toBe(200);
    expect(res.body.overallStatus).toBe('AC');
    expect(res.body.code).toContain('fake-judge');
    expect(res.body.testCases).toHaveLength(2);
    expect(res.body.testCases[0]).toMatchObject({ isSample: true, input: '1 2', expectedOutput: '3', actualOutput: '3' });
    expect(res.body.testCases[1]).toMatchObject({ isSample: false, status: 'AC', input: null, expectedOutput: null, actualOutput: null });
    // (The student's own code mentions the string: the stand-in judge's
    // program is "print this", so look at everything but the code.)
    const withoutCode = JSON.stringify({ ...res.body, code: null });
    expect(withoutCode).not.toContain(HIDDEN_EXPECTED);
    expect(withoutCode).not.toContain('secret in');
    // Solutions not released.
    expect(res.body.solutionState).toBe('not-released');
    expect(res.text).not.toContain(SOLUTION_MARKER);
  });

  it('shows the solution only when released and no attempt is left', async () => {
    const { teacher, student, examId, taskId } = await setup({ maxAttempts: 2 });
    await takeAc(student, examId, taskId);
    await teacher.patch(`/api/exams/${examId}`, { resultsReleased: true, solutionsReleased: true });
    const url = `/api/student/exams/${examId}/result/tasks/${taskId}`;

    // One attempt left: withheld.
    let res = await student.get(url);
    expect(res.body.solutionState).toBe('after-attempts');
    expect(res.text).not.toContain(SOLUTION_MARKER);

    // Last attempt used: shown.
    await takeAc(student, examId, taskId);
    res = await student.get(url);
    expect(res.body.solutionState).toBe('available');
    expect(res.body.solution.code).toContain(SOLUTION_MARKER);
  });

  it('is 409 during an attempt and 404 for a student who never submitted', async () => {
    const { teacher, student, examId, taskId } = await setup({ maxAttempts: 2 });
    await teacher.patch(`/api/exams/${examId}`, { resultsReleased: true, solutionsReleased: true });
    const url = `/api/student/exams/${examId}/result/tasks/${taskId}`;
    expect((await student.get(url)).status).toBe(404);
    await takeAc(student, examId, taskId);
    expect((await student.post(`/api/student/exams/${examId}/attempts`)).status).toBe(201);
    expect((await student.get(url)).status).toBe(409);
  });
});

describe('teacher feedback on a submission', () => {
  it('reaches the student and can be cleared; only an editor may write it', async () => {
    const { teacher, student, examId, taskId } = await setup();
    await takeAc(student, examId, taskId);
    const students = (await teacher.get(`/api/exams/${examId}/results`)).body.students;
    const studentId = students[0].id;
    const detail = (await teacher.get(`/api/exams/${examId}/students/${studentId}/submission-detail`)).body;
    const submissionId = detail.tasks[0].submissionId;
    expect(submissionId).toBeTruthy();
    expect(detail.tasks[0].feedback).toBe(null);

    const url = `/api/exams/${examId}/submissions/${submissionId}/feedback`;
    expect((await student.put(url, { comment: 'x' })).status).toBe(403);
    const saved = await teacher.put(url, { comment: '  よくできました  ' });
    expect(saved.status).toBe(200);
    expect(saved.body.feedback).toBe('よくできました');

    const result = (await student.get(`/api/student/exams/${examId}/result`)).body;
    expect(result.perTask[0].feedback).toBe('よくできました');
    const again = (await teacher.get(`/api/exams/${examId}/students/${studentId}/submission-detail`)).body;
    expect(again.tasks[0].feedback).toBe('よくできました');

    expect((await teacher.put(url, { comment: '' })).body.feedback).toBe(null);
    expect((await student.get(`/api/student/exams/${examId}/result`)).body.perTask[0].feedback).toBe(null);
  });

  it('is 404 for a submission of another exam', async () => {
    const { teacher, student, examId, taskId } = await setup();
    await takeAc(student, examId, taskId);
    const other = await createExam(teacher, { title: '別の試験' });
    const studentId = (await teacher.get(`/api/exams/${examId}/results`)).body.students[0].id;
    const submissionId = (await teacher.get(`/api/exams/${examId}/students/${studentId}/submission-detail`)).body
      .tasks[0].submissionId;
    expect((await teacher.put(`/api/exams/${other.examId}/submissions/${submissionId}/feedback`, { comment: 'x' })).status).toBe(404);
  });
});
