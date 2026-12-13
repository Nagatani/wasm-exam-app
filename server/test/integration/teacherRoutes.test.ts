import { afterEach, afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  Client,
  PASSWORD,
  createExam,
  draftBody,
  fakeProgram,
  prisma,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
} from './helpers';

// Teacher routes that the other files don't reach: the destructive DELETEs,
// course CRUD and its visibility consequences, the dashboard aggregate and the
// admin escape hatches.
beforeAll(startServer);
afterAll(stopServer);
beforeEach(resetDb);

describe('exams: list, read, delete', () => {
  it('lists and reads exams; DELETE cascades to tasks, attempts and submissions', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const exam = await createExam(teacher, { title: '消す試験', tasks: [{ title: 'Q1' }] });

    const list = await teacher.get('/api/exams');
    expect(list.status).toBe(200);
    expect(list.body.exams.map((e: { title: string }) => e.title)).toEqual(['消す試験']);
    const one = await teacher.get(`/api/exams/${exam.examId}`);
    expect(one.status).toBe(200);
    expect(one.body.exam.tasks).toMatchObject([{ title: 'Q1', _count: { testCases: 2 } }]);

    // A graded attempt, so the cascade has something to remove.
    await student.post(`/api/student/exams/${exam.examId}/attempts`);
    await student.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
    expect((await submitAndGrade(student, exam.examId)).attempt.score).toBe(10);
    expect(await prisma.submission.count()).toBe(1);

    expect((await teacher.delete(`/api/exams/${exam.examId}`)).status).toBe(204);
    expect(await prisma.exam.count()).toBe(0);
    expect(await prisma.task.count()).toBe(0);
    expect(await prisma.testCase.count()).toBe(0);
    expect(await prisma.examAttempt.count()).toBe(0);
    expect(await prisma.submission.count()).toBe(0);

    expect((await teacher.get(`/api/exams/${exam.examId}`)).status).toBe(404);
    expect((await teacher.delete(`/api/exams/${exam.examId}`)).status).toBe(404);
  });

  it('a student can neither read nor delete through the teacher routes', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const exam = await createExam(teacher);
    expect((await student.get(`/api/exams/${exam.examId}`)).status).toBe(403);
    expect((await student.delete(`/api/exams/${exam.examId}`)).status).toBe(403);
    expect((await student.delete(`/api/tasks/${exam.tasks[0].id}`)).status).toBe(403);
    expect((await student.delete(`/api/test-cases/${exam.tasks[0].testCaseIds[0]}`)).status).toBe(403);
    expect(await prisma.testCase.count()).toBe(2);
  });
});

describe('tasks, test cases and solutions', () => {
  it('reads the full task, adds a single test case, and deletes each part', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false });
    const taskId = exam.tasks[0].id;
    await teacher.put(`/api/tasks/${taskId}/solutions/js`, { code: 'print(3)' });

    const full = await teacher.get(`/api/tasks/${taskId}`);
    expect(full.status).toBe(200);
    expect(full.body.task.testCases.map((tc: { expectedOutput: string }) => tc.expectedOutput)).toEqual(['3', '30']);
    expect(full.body.task.solutions).toMatchObject([{ language: 'JS', code: 'print(3)' }]);

    const added = await teacher.post(`/api/tasks/${taskId}/test-cases`, {
      input: '5 5',
      expectedOutput: '10',
      isSample: false,
      order: 2,
    });
    expect(added.status).toBe(201);
    expect(added.body.testCase).toMatchObject({ input: '5 5', expectedOutput: '10', order: 2 });
    expect((await teacher.post(`/api/tasks/${taskId}/test-cases`, { input: '1' })).status).toBe(400);
    expect((await teacher.post('/api/tasks/nope/test-cases', { input: '', expectedOutput: '', order: 0 })).status).toBe(404);

    // Test case: delete, then 404 for the gone row (PATCH and DELETE).
    const tcId: string = added.body.testCase.id;
    expect((await teacher.delete(`/api/test-cases/${tcId}`)).status).toBe(204);
    expect(await prisma.testCase.count({ where: { taskId } })).toBe(2);
    expect((await teacher.delete(`/api/test-cases/${tcId}`)).status).toBe(404);
    expect((await teacher.patch(`/api/test-cases/${tcId}`, { expectedOutput: 'x' })).status).toBe(404);

    // Solution: an unknown language is refused; deleting is idempotent.
    expect((await teacher.delete(`/api/tasks/${taskId}/solutions/cobol`)).status).toBe(400);
    expect((await teacher.put(`/api/tasks/${taskId}/solutions/cobol`, { code: 'x' })).status).toBe(400);
    expect((await teacher.delete(`/api/tasks/${taskId}/solutions/js`)).status).toBe(204);
    expect(await prisma.solution.count()).toBe(0);
    expect((await teacher.delete(`/api/tasks/${taskId}/solutions/js`)).status).toBe(204);

    // Task: delete cascades its test cases; then 404.
    expect((await teacher.delete(`/api/tasks/${taskId}`)).status).toBe(204);
    expect(await prisma.testCase.count()).toBe(0);
    expect((await teacher.get(`/api/tasks/${taskId}`)).status).toBe(404);
    expect((await teacher.delete(`/api/tasks/${taskId}`)).status).toBe(404);
  });
});

describe('courses', () => {
  it('create, list, read, rename and delete; validation and 404s', async () => {
    const { client: teacher } = await signupTeacher();
    expect((await teacher.post('/api/courses', { name: '' })).status).toBe(400);
    const created = await teacher.post('/api/courses', { name: 'プログラミング基礎', term: '2026前期' });
    expect(created.status).toBe(201);
    const courseId: string = created.body.course.id;

    const list = await teacher.get('/api/courses');
    expect(list.body.courses).toMatchObject([{ id: courseId, name: 'プログラミング基礎', enrollmentCount: 0, examCount: 0 }]);

    const renamed = await teacher.patch(`/api/courses/${courseId}`, { name: '基礎演習' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.course.name).toBe('基礎演習');
    expect((await teacher.get(`/api/courses/${courseId}`)).body.course).toMatchObject({ name: '基礎演習', term: '2026前期' });

    expect((await teacher.delete(`/api/courses/${courseId}`)).status).toBe(204);
    expect((await teacher.get(`/api/courses/${courseId}`)).status).toBe(404);
    expect((await teacher.patch(`/api/courses/${courseId}`, { name: 'x' })).status).toBe(404);
    expect((await teacher.delete(`/api/courses/${courseId}`)).status).toBe(404);
    expect((await teacher.post(`/api/courses/${courseId}/enrollments`, { studentNumbers: ['s001'] })).status).toBe(404);
  });

  it('deleting a course makes its course-scoped exams visible to every student', async () => {
    const { client: teacher } = await signupTeacher();
    await signup('s001');
    const { client: outsider } = await signup('s002');
    const courseId: string = (await teacher.post('/api/courses', { name: 'A組' })).body.course.id;
    await teacher.post(`/api/courses/${courseId}/enrollments`, { studentNumbers: ['s001'] });
    await createExam(teacher, { title: 'A組の試験', courseId });

    expect((await outsider.get('/api/student/exams')).body.exams).toEqual([]);
    expect((await teacher.delete(`/api/courses/${courseId}`)).status).toBe(204);
    // onDelete SetNull: the exam survives, unscoped.
    expect((await prisma.exam.findFirstOrThrow()).courseId).toBeNull();
    expect((await outsider.get('/api/student/exams')).body.exams.map((e: { title: string }) => e.title)).toEqual([
      'A組の試験',
    ]);
  });

  it('the roster shows a provisioned student’s initial password only to teachers, until the first change', async () => {
    const { client: teacher } = await signupTeacher();
    const courseId: string = (await teacher.post('/api/courses', { name: 'B組' })).body.course.id;
    const bulk = await teacher.post('/api/students/bulk', {
      courseId,
      students: [{ studentNumber: 's100', displayName: '学生 太郎' }],
    });
    expect(bulk.status).toBe(201);
    const initial: string = bulk.body.created[0].initialPassword;

    const roster = async () => (await teacher.get(`/api/courses/${courseId}`)).body.course.students;
    expect(await roster()).toMatchObject([{ studentNumber: 's100', initialPassword: initial, mustChangePassword: true }]);

    const student = new Client();
    expect((await student.post('/api/auth/login', { studentNumber: 's100', password: initial })).status).toBe(200);
    expect((await student.get(`/api/courses/${courseId}`)).status).toBe(403);
    expect((await student.get('/api/courses')).status).toBe(403);

    expect(
      (await student.post('/api/auth/change-password', { currentPassword: initial, newPassword: PASSWORD })).status,
    ).toBe(200);
    expect(await roster()).toMatchObject([{ studentNumber: 's100', initialPassword: null, mustChangePassword: false }]);
  });
});

describe('teacher dashboard', () => {
  it('aggregates scores and submission rates per course from graded attempts', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: s1 } = await signup('s001');
    await signup('s002');
    const exam = await createExam(teacher, { title: '小テスト', tasks: [{ points: 10 }] });
    await createExam(teacher, { title: '下書き', publish: false });

    await s1.post(`/api/student/exams/${exam.examId}/attempts`);
    await s1.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
    await submitAndGrade(s1, exam.examId);

    const res = await teacher.get('/api/exams/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.overview).toMatchObject({
      totalStudents: 2,
      publishedExams: 1,
      publishedPractices: 0,
      draftCount: 1,
    });
    const common = res.body.courses.find((c: { id: string | null }) => c.id === null);
    expect(common.exams).toEqual([
      expect.objectContaining({
        title: '小テスト',
        taskCount: 1,
        totalPoints: 10,
        submittedCount: 1,
        gradingCount: 0,
        avgScore: 10,
        avgRate: 100,
        submissionRate: 50,
      }),
    ]);
  });
});

describe('admin routes', () => {
  const savedPerIp = process.env.LOGIN_MAX_FAILURES_PER_IP;
  afterEach(() => {
    if (savedPerIp === undefined) delete process.env.LOGIN_MAX_FAILURES_PER_IP;
    else process.env.LOGIN_MAX_FAILURES_PER_IP = savedPerIp;
  });

  it('clear-ip-lockout lifts the shared-IP lock but not a per-account one', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    await signup('s002');
    const anon = new Client();
    expect((await anon.post('/api/admin/clear-ip-lockout', {})).status).toBe(401);
    expect((await student.post('/api/admin/clear-ip-lockout', {})).status).toBe(403);
    expect((await teacher.post('/api/admin/clear-ip-lockout', { ip: '' })).status).toBe(400);

    // s001 locks their own account (10 failures); the IP cap (12) trips
    // with two more failures against s002.
    process.env.LOGIN_MAX_FAILURES_PER_IP = '12';
    for (let i = 0; i < 10; i++) await anon.post('/api/auth/login', { studentNumber: 's001', password: 'wrongpassword' });
    for (let i = 0; i < 2; i++) await anon.post('/api/auth/login', { studentNumber: 's002', password: 'wrongpassword' });
    expect((await anon.post('/api/auth/login', { studentNumber: 's002', password: PASSWORD })).status).toBe(429);

    const cleared = await teacher.post('/api/admin/clear-ip-lockout', {});
    expect(cleared.status).toBe(200);
    expect(cleared.body.cleared).toBeGreaterThanOrEqual(1);
    expect((await anon.post('/api/auth/login', { studentNumber: 's002', password: PASSWORD })).status).toBe(200);
    expect((await anon.post('/api/auth/login', { studentNumber: 's001', password: PASSWORD })).status).toBe(429);
  });

  it('service-health reports db, judge and queue metrics to teachers only', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    expect((await new Client().get('/api/admin/service-health')).status).toBe(401);
    expect((await student.get('/api/admin/service-health')).status).toBe(403);
    const res = await teacher.get('/api/admin/service-health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ db: 'ok', judge: 'ok' });
    expect(res.body.metrics.execution).toMatchObject({ active: 0, interactiveWaiting: 0, backgroundWaiting: 0 });
    expect(res.body.metrics.grading).toMatchObject({ running: 0, queued: 0, retrying: 0 });
  });

  it('promote-to-teacher: 400 without a number, 404 for an unknown one', async () => {
    const { client: teacher } = await signupTeacher();
    expect((await teacher.post('/api/admin/promote-to-teacher', {})).status).toBe(400);
    expect((await teacher.post('/api/admin/promote-to-teacher', { targetStudentNumber: 'nobody' })).status).toBe(404);
  });
});
