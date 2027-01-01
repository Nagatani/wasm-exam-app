import { after, before, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { createRoutes } from '../../src/app.ts';
import {
  Client, createExam, draftBody, fakeProgram, getBaseUrl, one, outcomes, resetDb, signup, signupTeacher, startServer, stopServer,
  submitAndGrade, sql, waitForGradingIdle,
} from './helpers.ts';

// What every API route has to hold, checked over the routes the app really
// registers — a new one is covered (or missed here, which fails) by itself:
//  1. without a session it is a 401, with a student's a 403, unless listed;
//  2. no input makes it a 500: each field of a valid body, each path
//     parameter and query value is replaced by awkward ones in turn;
//  3. nor do simultaneous requests, or a deletion in between.

before(startServer);
after(stopServer);

const routes = createRoutes().routes().filter((r) => r.path.startsWith('/api/'));
const name = (r: { method: string; path: string }) => `${r.method} ${r.path}`;

const PUBLIC = new Set([
  'GET /api/health', 'POST /api/csp-report', 'GET /api/auth/signup-status', 'POST /api/auth/signup', 'POST /api/auth/login',
  'POST /api/auth/logout', 'POST /api/auth/reset-with-recovery-code', 'POST /api/auth/request-password-reset',
]);
const forStudents = (path: string) => /^\/api\/(auth|student)\//.test(path);

const NUL = 'a\u0000b';
const AWKWARD: unknown[] = [
  null, '', ' ', NUL, '\ud800', '日本語😀', "'; --", '%', '\\', 'x'.repeat(70_000), 0, -1, 1.5, 1e-320, 2 ** 31, 2 ** 53, 1e300, true, [], [null], [NUL], ['x', 'x'], {},
  { toString: 1 }, '9999-12-31T23:59:59Z', '+275760-09-13T00:00:00.000Z', '-000001-01-01T00:00:00Z',
];
const AWKWARD_SEGMENTS = ['%00', 'a%00b', '%F0%9F%98%80', "'", '%25', '..%2F..', 'x'.repeat(3000), 'constructor', '__proto__', '-1', '%ED%A0%80'];

// `value` with one of its parts replaced, for every part (objects and the
// first element of arrays, to any depth).
function* variants(value: unknown): Generator<unknown> {
  yield* AWKWARD;
  if (Array.isArray(value)) {
    if (value.length > 0) for (const v of variants(value[0])) yield [v, ...value.slice(1)];
  } else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      for (const v of variants(inner)) yield { ...value, [key]: v };
      const { [key]: _, ...rest } = value as Record<string, unknown>;
      yield rest;
    }
  }
}

async function setup() {
  await resetDb();
  const { client: teacher } = await signupTeacher();
  const { client: student, userId: studentId } = await signup('s001');
  const { client: student2, userId } = await signup('s002');
  await signup('t002');
  await teacher.post('/api/admin/promote-to-teacher', { targetStudentNumber: 't002' });
  const exam = await createExam(teacher, { maxAttempts: null, tasks: [{}, {}] });
  const practice = await createExam(teacher, { mode: 'PRACTICE' });
  const java = await createExam(teacher, { mode: 'PRACTICE', tasks: [{ language: 'JAVA' }] });
  const course = (await teacher.post('/api/courses', { name: 'A', term: null })).body.course;
  const other = (await teacher.post('/api/courses', { name: 'B', term: null })).body.course;
  await teacher.post(`/api/courses/${course.id}/enrollments`, { studentNumbers: ['s001'] });
  const announcement = (await teacher.post('/api/announcements', { title: 'A' })).body.announcement;

  await student.post(`/api/student/exams/${exam.examId}/attempts`);
  await student.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
  await submitAndGrade(student, exam.examId);
  const attemptId = (await one('exam_attempts', { studentId })).id;
  const submissionId = (await one('submissions', { studentId })).id;
  await student.post(`/api/student/exams/${exam.examId}/code-claims`, {
    attemptId, taskId: exam.tasks[1].id, code: 'x', savedAt: new Date().toISOString(),
  });
  const claimId = (await one('code_claims', { attemptId })).id;
  // The second student is answering.
  await student2.post(`/api/student/exams/${exam.examId}/attempts`);
  await student.post(`/api/student/practice/tasks/${practice.tasks[0].id}/submit`, {
    code: 'x', compileFailed: false, outcomes: outcomes(practice.tasks[0].testCaseIds, ['3', '30']),
  });
  return {
    teacher, student, student2, studentId, userId, exam, practice, java, course, other, announcement, attemptId, submissionId, claimId,
  };
}

type World = Awaited<ReturnType<typeof setup>>;

// A valid body for every route that reads one.
function bodies(w: World): Record<string, unknown> {
  const date = '2027-01-01T00:00:00.000Z';
  const [task] = w.exam.tasks;
  const run = { compileFailed: false, outcomes: [{ testCaseId: task.testCaseIds[0], stage: 'success', stdout: '3', timeMs: 1 }] };
  const practiceRun = { code: 'x', ...run, outcomes: outcomes(w.practice.tasks[0].testCaseIds, '3') };
  const activity = { events: [{ type: 'PASTE_EXTERNAL', ago: 5, chars: 3 }, { type: 'LEAVE', ago: 5, seconds: 3 }] };
  const testCase = { input: '1', expectedOutput: '1', isSample: true, timeLimitMs: 2000, memoryLimitMb: 128, order: 3,
    files: [{ name: 'a.txt', content: '1' }], expectedFiles: [{ name: 'b.txt', content: '2' }],
  };
  const taskFields = {
    order: 1, title: 'T', statementMarkdown: 'S', starterCode: 'x', points: 5, comparisonMode: 'FLOAT', floatTolerance: 0.001,
    allowPartialCredit: true, tags: ['a'],
  };
  const portableTask = {
    ...taskFields, language: 'JS', aiHintEnabled: true, aiHintMaxStage: 2, objectiveIndex: 0,
    testCases: [{ ...testCase }], solutions: [{ language: 'JS', code: 'x' }],
  };
  const { order: _order, ...importTask } = portableTask;
  const examFields = {
    title: 'E', description: 'D', timeLimitMinutes: 30, maxAttempts: 2, opensAt: date, closesAt: '2027-01-02T00:00:00.000Z',
    courseId: w.course.id, defaultLanguage: 'JS', resultsReleased: true, solutionsReleased: true, isTrial: true, editorCompletion: true,
    dueAt: date, scoresHeld: true, startCode: 'x',
  };
  const images = [{ name: 'a.png', data: 'iVBORw0KGgo=' }];
  const examFile = {
    format: 'wasm-exam/v2', images,
    exams: [{
      exam: { ...examFields, mode: 'EXAM', status: 'PUBLISHED', course: { name: 'A', term: null } },
      objectives: [{ unit: 'u', description: 'd' }], tasks: [{ ...importTask, isPublic: true }],
    }],
  };
  return {
    'POST /api/csp-report': { 'csp-report': { 'document-uri': 'http://x/', 'violated-directive': 'script-src', 'blocked-uri': 'eval' } },
    'POST /api/auth/signup': { studentNumber: 'n1', password: 'password123', displayName: 'N' },
    'POST /api/auth/login': { studentNumber: 'n1', password: 'password123' },
    'POST /api/auth/change-password': { currentPassword: 'wrong-password', newPassword: 'password123' },
    'POST /api/auth/recovery-codes/regenerate': { currentPassword: 'password123' },
    'POST /api/auth/reset-with-recovery-code': { studentNumber: 's001', recoveryCode: 'AAAA-BBBB-CCCC', newPassword: 'password123' },
    'POST /api/auth/request-password-reset': { studentNumber: 's001' },
    'POST /api/admin/promote-to-teacher': { targetStudentNumber: 't002' },
    'POST /api/admin/demote-teacher': { targetStudentNumber: 'nobody' },
    'POST /api/admin/set-admin': { targetStudentNumber: 't002', isAdmin: false },
    'POST /api/admin/transfer-exams': { fromStudentNumber: 't002', toStudentNumber: 'teacher01', keepAsEditor: true },
    'POST /api/admin/clear-account-lockout': { studentNumber: 's001' },
    'POST /api/admin/clear-ip-lockout': { ip: '10.0.0.1' },
    'POST /api/exams': { ...examFields, mode: 'EXAM' },
    'PATCH /api/exams/:examId': { ...examFields, status: 'PUBLISHED', expected: { title: 'E' } },
    // Reads the file as /import does, where every part of it is varied.
    'POST /api/exams/import/check': { format: 'wasm-exam/v2', images: [], exams: [] },
    'POST /api/exams/import': {
      file: examFile, publicTasks: true, parts: ['solutions'],
      exams: [{ index: 0, settings: { ...examFields, mode: 'EXAM', status: 'PUBLISHED', practiceDuringExam: true, shuffleTasks: true } }],
    },
    'POST /api/exams/export': { examIds: [w.exam.examId], parts: ['solutions'] },
    'POST /api/exams/:examId/tasks/import': { format: 'wasm-exam-task/v1', tasks: [{ ...importTask }], images },
    'POST /api/exams/samples': { mode: 'EXAM', language: 'NOPE' },
    'POST /api/exams/:examId/duplicate': { as: 'PRACTICE' },
    'PUT /api/exams/:examId/objectives': { objectives: [{ id: 'x', unit: 'u', description: 'd' }] },
    'POST /api/exams/:examId/scaffold': {
      objectives: [{ unit: 'u', description: 'd', tasks: [{ title: 'T', statementMarkdown: 'S', starterCode: 'x', points: 1, comparisonMode: 'EXACT', tags: ['a'] }] }],
    },
    'POST /api/exams/:examId/editors': { studentNumber: 't002' },
    'PUT /api/exams/:examId/creator': { studentNumber: 'teacher01', keepAsEditor: true },
    'PUT /api/exams/:examId/students/:studentId/extra-attempts': { extraAttempts: 1 },
    'PUT /api/exams/:examId/students/:studentId/time-extension': { extraMinutes: 1 },
    'POST /api/exams/:examId/time-extensions': { studentIds: [], addMinutes: 1 },
    'PUT /api/exams/:examId/students/:studentId/late-access': { closesAt: null },
    'POST /api/exams/:examId/notices': { body: 'n' },
    'POST /api/exams/:examId/regrade': { scope: 'stale' },
    'PUT /api/exams/:examId/submissions/:submissionId/feedback': { comment: 'c' },
    'PUT /api/exams/:examId/practice-stats/submissions/:submissionId/feedback': { comment: 'c' },
    'PUT /api/exams/:examId/attempts/:attemptId/feedback': { comment: 'c' },
    'PUT /api/exams/:examId/students/:studentId/signal-review': { attemptId: w.attemptId, add: ['LOW_SCORE:'], remove: ['STUCK:x'], note: 'n' },
    'PUT /api/exams/:examId/code-claims/:claimId/decision': { accept: false, reply: 'r' },
    'POST /api/exams/:examId/tasks': { ...taskFields, language: 'JS' },
    'POST /api/courses': { name: 'C', term: 'T' },
    'PATCH /api/courses/:courseId': { name: 'C', term: 'T' },
    'PUT /api/courses/:courseId/archived': { archived: false },
    'POST /api/courses/:courseId/copy-exams': { targetCourseId: w.other.id, examIds: [w.exam.examId] },
    'POST /api/courses/:courseId/enrollments': { studentNumbers: ['s001'] },
    'POST /api/courses/:courseId/assistants': { studentNumber: 's002' },
    'POST /api/announcements': { title: 'A', body: 'B', courseId: w.course.id, startsAt: date, expiresAt: date },
    'PATCH /api/announcements/:id': { title: 'A', body: 'B', courseId: w.course.id, startsAt: date, expiresAt: date },
    'POST /api/students/display-names': { updates: [{ studentNumber: 's002', displayName: 'N' }] },
    'POST /api/students/set-disabled': { studentNumbers: ['nobody'], disabled: false },
    'POST /api/students/bulk': { students: [{ studentNumber: 'n2', displayName: 'N' }], courseId: w.course.id },
    'POST /api/students/reset-password': { studentNumber: 'nobody' },
    'POST /api/students/force-logout': { studentNumber: 'nobody' },
    'PATCH /api/tasks/:taskId': { ...taskFields, language: 'JS', isPublic: true, aiHintEnabled: true, aiHintMaxStage: 2, explanationMarkdown: 'e', solutionAfterSolved: true, objectiveId: null, expected: { title: 'T' } },
    'POST /api/tasks/:taskId/check-solution': { code: 'x', inputs: ['1'] },
    'POST /api/tasks/:taskId/test-cases': testCase,
    'POST /api/tasks/:taskId/test-cases/bulk': { cases: [testCase], replace: false },
    'POST /api/tasks/:taskId/test-cases/bulk-delete': { ids: ['x'] },
    'POST /api/tasks/:taskId/test-cases/bulk-sample': { ids: [task.testCaseIds[1]], isSample: true },
    'POST /api/tasks/:taskId/duplicate': { examId: w.practice.examId },
    'PUT /api/tasks/:taskId/solutions/:language': { code: 'x', expectedCode: 'x' },
    'PUT /api/tasks/:taskId/wrong-answers': { wrongAnswers: [{ note: 'n', code: 'x' }], expected: [] },
    'POST /api/tasks/:taskId/solution-check-result': {
      code: 'x', comparisonMode: 'EXACT', floatTolerance: 1, cases: [{ id: task.testCaseIds[0], input: '1', expectedOutput: '1', passed: true }],
    },
    'PATCH /api/test-cases/:testCaseId': { ...testCase, expected: { input: '1' } },
    'POST /api/student/exams/:examId/attempts': { startCode: 'x' },
    'PUT /api/student/tasks/:taskId/draft': { ...draftBody('x'), expectedCode: 'x' },
    'POST /api/student/tasks/:taskId/activity': activity,
    'POST /api/student/tasks/:taskId/run': run,
    'POST /api/student/exams/:examId/code-claims': { attemptId: w.attemptId, taskId: task.id, code: 'y', note: 'n', savedAt: date },
    'POST /api/student/practice/tasks/:taskId/activity': activity,
    'POST /api/student/practice/tasks/:taskId/run': practiceRun,
    'POST /api/student/practice/tasks/:taskId/submit': practiceRun,
    'PUT /api/student/practice/tasks/:taskId/note': { note: 'n' },
  };
}

// Routes that write but read no body.
const NO_BODY = new Set([
  'POST /api/auth/logout', 'POST /api/admin/grading/retry', 'POST /api/admin/self-test', 'POST /api/admin/runtimes/refresh',
  'POST /api/student/exams/:examId/submit', 'POST /api/students/reset-requests/:id/approve', 'POST /api/students/reset-requests/:id/reject',
  'POST /api/tasks/:taskId/regrade', 'POST /api/uploads',
]);

const NOT_REPEATED = new Set(['POST /api/auth/logout', 'POST /api/admin/self-test', 'POST /api/admin/runtimes/refresh']);

const QUERIES = ['q', 'status', 'studentNumber', 'offset', 'examId', 'attempt', 'language', 'tags', 'tagMatch', 'scope'];

function params(w: World, path: string): Record<string, string> {
  const practice = path.startsWith('/api/student/practice') || path.includes('practice-stats');
  const exam = practice ? w.practice : w.exam;
  return {
    examId: exam.examId, taskId: exam.tasks[0].id, testCaseId: exam.tasks[0].testCaseIds[0], courseId: w.course.id,
    studentId: w.studentId, userId: w.userId, submissionId: w.submissionId, attemptId: w.attemptId, claimId: w.claimId,
    id: w.announcement.id, language: 'JS',
  };
}
const fill = (path: string, p: Record<string, string>) => path.replace(/:(\w+)/g, (_, key) => p[key] ?? `missing-${key}`);

async function call(client: Client, method: string, path: string, body?: unknown) {
  const res = await fetch(getBaseUrl() + path, {
    method,
    headers: { cookie: client.cookieHeader(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
}

describe('every API route', () => {
  it('needs a session, and a teacher’s one outside the student API', async () => {
    const w = await setup();
    const nobody = new Client();
    const wrong: string[] = [];
    for (const r of routes) {
      if (PUBLIC.has(name(r))) continue;
      const path = fill(r.path, params(w, r.path));
      const anonymous = await call(nobody, r.method, path, r.method === 'GET' ? undefined : {});
      if (anonymous.status !== 401) wrong.push(`${name(r)} without a session: ${anonymous.status}`);
      if (forStudents(r.path)) continue;
      const asStudent = await call(w.student, r.method, path, r.method === 'GET' ? undefined : {});
      if (asStudent.status !== 403) wrong.push(`${name(r)} as a student: ${asStudent.status}`);
    }
    expect(wrong).toEqual([]);
    for (const p of PUBLIC) expect(routes.map(name)).toContain(p);
  });

  // Thousands of requests: longer than the suite's limit on a busy computer.
  it('answers awkward input without a 500', { timeout: 240_000 }, async () => {
    const w = await setup();
    const valid = bodies(w);
    const known = new Set(routes.map(name));
    // Keep the list above in step with the routes.
    expect(Object.keys(valid).filter((k) => !known.has(k))).toEqual([]);
    expect(
      routes.filter((r) => !['GET', 'DELETE'].includes(r.method) && !NO_BODY.has(name(r)) && !(name(r) in valid)).map(name),
    ).toEqual([]);

    const failed = new Map<string, string>();
    let requests = 0;
    const check = async (route: string, client: Client, method: string, path: string, body?: unknown) => {
      requests += 1;
      const { status, text } = await call(client, method, path, body);
      if (status < 500) return;
      const what = `${path.slice(0, 120)} ${body === undefined ? '' : JSON.stringify(body)?.slice(0, 400)}`;
      if (!failed.has(route)) failed.set(route, `${route} → ${status} ${text.slice(0, 80)} for ${what}`);
    };

    for (const r of routes) {
      const route = name(r);
      // The session is gone after a logout; the others are slow (a run of every language, a download) and take no input.
      if (NOT_REPEATED.has(route)) continue;
      const p = params(w, r.path);
      const client = r.path.startsWith('/api/student/tasks') ? w.student2 : forStudents(r.path) ? w.student : w.teacher;
      const body = valid[route];
      for (const key of [...r.path.matchAll(/:(\w+)/g)].map((m) => m[1])) {
        for (const value of AWKWARD_SEGMENTS) await check(route, client, r.method, fill(r.path, { ...p, [key]: value }), body);
      }
      const path = fill(r.path, p);
      if (r.method === 'GET') {
        await check(route, client, 'GET', path);
        for (const q of QUERIES) {
          for (const value of ['%00', '', '-1', '1.5', '1e99', '%25', '%5C', 'x&' + q + '=y', '99999999999999999999']) {
            await check(route, client, 'GET', `${path}?${q}=${value}`);
          }
        }
      } else if (body !== undefined) {
        await check(route, client, r.method, path, body);
        const pending = [...variants(body)];
        // A few at a time: many write the same row, so not all at once.
        while (pending.length > 0) {
          await Promise.all(pending.splice(0, 8).map((v) => check(route, client, r.method, path, v)));
        }
      }
    }
    await waitForGradingIdle();
    console.log(`route contract: ${routes.length} routes, ${requests} requests`);
    expect([...failed.values()]).toEqual([]);
    expect(await sql`SELECT 1 AS ok`).toHaveLength(1);
  });

  // Two teachers, a double click, a deletion in another tab: the loser gets an
  // answer it can show, never a 500.
  it('answers simultaneous requests, and a deletion in between, without a 500', async () => {
    const failed = new Set<string>();
    const writes = routes.filter((r) => r.method !== 'GET' && !NOT_REPEATED.has(name(r)));
    for (const r of writes) {
      const w = await setup();
      const body = bodies(w)[name(r)];
      const p = params(w, r.path);
      const client = r.path.startsWith('/api/student/tasks') || r.path.endsWith('/submit') && !r.path.includes('practice')
        ? w.student2 : forStudents(r.path) ? w.student : w.teacher;
      const send = async () => {
        const { status, text } = await call(client, r.method, fill(r.path, p), body);
        if (status >= 500) failed.add(`${name(r)} → ${status} ${text.slice(0, 80)}`);
      };
      await Promise.all([send(), send(), send(), send()]);
      // What the route works on goes away while it runs.
      const parents = [
        /:(examId|taskId|submissionId|attemptId|claimId|testCaseId)/.test(r.path) && `/api/exams/${p.examId}`,
        /:(taskId|testCaseId|claimId)/.test(r.path) && `/api/tasks/${p.taskId}`,
        /:courseId|courses|students\/bulk|announcements/.test(r.path) && `/api/courses/${p.courseId}`,
      ].filter((x) => typeof x === 'string');
      for (const parent of parents.reverse()) await Promise.all([send(), call(w.teacher, 'DELETE', parent), send(), send()]);
      await waitForGradingIdle();
    }
    expect([...failed]).toEqual([]);
  });
});
