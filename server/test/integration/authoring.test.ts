import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  createExam,
  draftBody,
  getBaseUrl,
  outcomes,
  count,
  one,
  all,
  update,
  insert,
  examWithTasks,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  type Client,
  importFile,
} from './helpers.ts';
import { sql } from '../../src/lib/db.ts';
import { OUTPUT_LIMIT_BYTES } from '../../../judge/runner/shared/output.js';
import { taskFilesProblem } from '../../../shared/taskFiles.js';
import {
  JAVA_MEMORY_LIMIT_MB,
  JAVA_TIME_LIMIT_MS,
  MAX_CODE_BYTES,
  MAX_TASK_INPUT_BYTES,
} from '../../../judge/runner/shared/limits.js';

before(startServer);
after(stopServer);
beforeEach(resetDb);

// Two teachers: the first signup is TEACHER automatically, the second is
// promoted through the real admin route.
async function twoTeachers() {
  const { client: t1 } = await signupTeacher('teacher01');
  const { client: t2 } = await signup('teacher02');
  expect((await t1.post('/api/admin/promote-to-teacher', { targetStudentNumber: 'teacher02' })).status).toBe(200);
  return { t1, t2 };
}

async function tagTask(teacher: Client, taskId: string, tags: string[], isPublic: boolean) {
  const res = await teacher.patch(`/api/tasks/${taskId}`, { tags, isPublic });
  expect(res.status).toBe(200);
}

describe('task bank', () => {
  async function setup() {
    const { t1, t2 } = await twoTeachers();
    const e1 = await createExam(t1, {
      publish: false,
      tasks: [
        { title: '配列の合計', language: 'C' },
        { title: '文字列の反転', language: 'PYTHON' },
      ],
    });
    await tagTask(t1, e1.tasks[0].id, ['配列', 'ループ'], true);
    await tagTask(t1, e1.tasks[1].id, ['文字列'], false);
    const e2 = await createExam(t2, { publish: false, tasks: [{ title: '素数判定', language: 'JS' }] });
    await tagTask(t2, e2.tasks[0].id, ['ループ'], false);
    return { t1, t2, e1, e2 };
  }
  const titles = (res: { body: { tasks: { title: string }[] } }) => res.body.tasks.map((t) => t.title).sort();

  it('scope=all is the caller’s own tasks plus other teachers’ public ones', async () => {
    const { t1, t2 } = await setup();
    expect(titles(await t1.get('/api/task-bank'))).toEqual(['文字列の反転', '配列の合計'].sort());
    expect(titles(await t2.get('/api/task-bank'))).toEqual(['素数判定', '配列の合計'].sort());
  });

  it('each entry carries aggregate usage stats for that exact task', async () => {
    const { t1, e1 } = await setup();
    const taskId = e1.tasks[0].id; // 配列の合計
    const { userId: a } = await signup('s001');
    const { userId: b } = await signup('s002');
    const base = { taskId, language: 'C' as const, code: 'x', results: [] };
    await insert('submissions', [
      { ...base, examId: e1.examId, studentId: a, overallStatus: 'AC' },
      { ...base, examId: e1.examId, studentId: b, overallStatus: 'WA' },
      { ...base, examId: e1.examId, studentId: b, overallStatus: 'AC' },
    ]);
    await insert('practice_submissions', [
      { ...base, studentId: a, overallStatus: 'WA' },
      { ...base, studentId: a, overallStatus: 'AC' },
      { ...base, studentId: b, overallStatus: 'WA' },
    ]);
    const rows = (await t1.get('/api/task-bank')).body.tasks as { title: string; stats: unknown }[];
    expect(rows.find((r) => r.title === '配列の合計')!.stats).toEqual({
      examSubmissions: 3,
      examAccepted: 2,
      practiceStudents: 2,
      practiceSolvedStudents: 1,
    });
    expect(rows.find((r) => r.title === '文字列の反転')!.stats).toEqual({
      examSubmissions: 0,
      examAccepted: 0,
      practiceStudents: 0,
      practiceSolvedStudents: 0,
    });
  });

  it('copies in other exams are one entry, the newest, with the past versions', async () => {
    const { t1, t2, e1 } = await setup();
    const source = e1.tasks[0].id; // 配列の合計
    const next = await createExam(t1, { publish: false, title: '翌年度', tasks: [] });
    const copy = (await t1.post(`/api/tasks/${source}/duplicate`, { examId: next.examId })).body.task;
    const again = (await t1.post(`/api/exams/${next.examId}/duplicate`)).body.exam;

    const { tasks } = (await t1.get('/api/task-bank')).body as {
      tasks: { title: string; examTitle: string; pastVersions: { id: string }[] }[];
    };
    const entry = tasks.filter((t) => t.title === '配列の合計');
    expect(entry).toHaveLength(1);
    expect(entry[0]!.examTitle).toBe(again.title);
    expect(entry[0]!.pastVersions.map((v) => v.id)).toEqual([copy.id, source]);
    // Someone who only sees the public one sees no private version.
    const seen = (await t2.get('/api/task-bank?scope=public')).body.tasks;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ id: source, pastVersions: [] });

    // Within one exam a copy is the start of another task.
    await t1.post(`/api/tasks/${source}/duplicate`, {});
    expect(titles(await t1.get('/api/task-bank'))).toContain('配列の合計（コピー）');
  });

  it('scope=mine / scope=public', async () => {
    const { t2 } = await setup();
    expect(titles(await t2.get('/api/task-bank?scope=mine'))).toEqual(['素数判定']);
    expect(titles(await t2.get('/api/task-bank?scope=public'))).toEqual(['配列の合計']);
  });

  it('filters by title or statement substring (case-insensitive), language and tags (match-any)', async () => {
    const { t1, e1 } = await setup();
    await t1.patch(`/api/tasks/${e1.tasks[1].id}`, {
      statementMarkdown: '入力された文字列を逆順に出力せよ。キーワード: palindrome',
    });
    expect(titles(await t1.get(`/api/task-bank?q=${encodeURIComponent('合計')}`))).toEqual(['配列の合計']);
    expect(titles(await t1.get('/api/task-bank?q=PALINDROME'))).toEqual(['文字列の反転']);
    expect(titles(await t1.get('/api/task-bank?language=python'))).toEqual(['文字列の反転']);
    expect(titles(await t1.get(`/api/task-bank?tags=${encodeURIComponent('文字列,ループ')}`))).toEqual(
      ['文字列の反転', '配列の合計'].sort(),
    );
  });

  it('supports sort=title and sort=points and returns statementPreview without full statementMarkdown', async () => {
    const { t1 } = await twoTeachers();
    const e = await createExam(t1, {
      publish: false,
      tasks: [
        { title: 'B問題', language: 'C', points: 10 },
        { title: 'A問題', language: 'C', points: 50 },
        { title: 'C問題', language: 'C', points: 30 },
      ],
    });
    await t1.patch(`/api/tasks/${e.tasks[0].id}`, { statementMarkdown: '  行1\n行2  ' });

    const byTitle = (await t1.get('/api/task-bank?sort=title')).body.tasks;
    expect(byTitle.map((t: { title: string }) => t.title)).toEqual(['A問題', 'B問題', 'C問題']);

    const byPoints = (await t1.get('/api/task-bank?sort=points')).body.tasks;
    expect(byPoints.map((t: { points: number }) => t.points)).toEqual([50, 30, 10]);

    const bRow = byTitle.find((t: { title: string }) => t.title === 'B問題');
    expect(bRow.statementPreview).toBe('行1 行2');
    expect(bRow).not.toHaveProperty('statementMarkdown');
  });

  it('never returns statement, test cases or solutions — only summary rows', async () => {
    const { t2 } = await setup();
    const row = (await t2.get('/api/task-bank?scope=public')).body.tasks[0];
    expect(row).toMatchObject({ title: '配列の合計', mine: false, isPublic: true, testCaseCount: 2 });
    expect(row).not.toHaveProperty('testCases');
    expect(row).not.toHaveProperty('statementMarkdown');
    expect(row).not.toHaveProperty('solutions');
  });

  it('tag autocomplete only covers visible tasks', async () => {
    const { t2 } = await setup();
    // t1's private '文字列' tag must not leak to t2.
    expect((await t2.get('/api/task-bank/tags')).body.tags.sort()).toEqual(['ループ', '配列'].sort());
  });

  it('adding a bank result duplicates it (with test cases + solution) into the target exam', async () => {
    const { t1, t2, e1, e2 } = await setup();
    await t1.put(`/api/tasks/${e1.tasks[0].id}/solutions/c`, { code: 'int main(){}' });
    const res = await t2.post(`/api/tasks/${e1.tasks[0].id}/duplicate`, { examId: e2.examId });
    expect(res.status).toBe(201);
    expect(res.body.task).toMatchObject({
      examId: e2.examId,
      title: '配列の合計',
      order: 1,
      tags: ['配列', 'ループ'],
    });
    expect(res.body.task.testCases).toHaveLength(2);
    expect(res.body.task.solutions).toEqual([expect.objectContaining({ language: 'C', code: 'int main(){}' })]);
    // The source is untouched.
    expect(await count('test_cases', { taskId: e1.tasks[0].id })).toBe(2);
  });

  it('requires every tag with tagMatch=all, and includes co-edited exams’ tasks', async () => {
    const { t1, t2, e1 } = await setup();
    const both = encodeURIComponent('配列,ループ');
    expect(titles(await t2.get(`/api/task-bank?tags=${both}`))).toEqual(['素数判定', '配列の合計'].sort());
    expect(titles(await t2.get(`/api/task-bank?tags=${both}&tagMatch=all`))).toEqual(['配列の合計']);
    expect(titles(await t2.get('/api/task-bank?scope=editable'))).toEqual(['素数判定']);
    const t2Number = (await t2.get('/api/auth/me')).body.user.studentNumber;
    expect((await t1.post(`/api/exams/${e1.examId}/editors`, { studentNumber: t2Number })).status).toBe(201);
    const all = ['文字列の反転', '素数判定', '配列の合計'].sort();
    expect(titles(await t2.get('/api/task-bank?scope=editable'))).toEqual(all);
    expect(titles(await t2.get('/api/task-bank'))).toEqual(all);
    expect(titles(await t2.get('/api/task-bank?scope=mine'))).toEqual(['素数判定']);
    expect((await t2.get('/api/task-bank')).body.truncated).toBe(false);
  });

  it('is teacher-only', async () => {
    await setup();
    const { client: student } = await signup('s001');
    expect((await student.get('/api/task-bank')).status).toBe(403);
  });
});

describe('test case text', () => {
  it('is stored with \\n line endings, whichever route saves it', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false });
    const taskId = exam.tasks[0].id;
    const one = await teacher.post(`/api/tasks/${taskId}/test-cases`, {
      input: '1\r\n2\r\n',
      expectedOutput: '3\r\n',
      order: 0,
    });
    expect(one.body.testCase).toMatchObject({ input: '1\n2\n', expectedOutput: '3\n' });
    const bulk = await teacher.post(`/api/tasks/${taskId}/test-cases/bulk`, {
      cases: [{ input: 'a\rb', expectedOutput: 'c\r\n' }],
    });
    expect(bulk.body.testCases.at(-1)).toMatchObject({ input: 'a\nb', expectedOutput: 'c\n' });
    const patched = await teacher.patch(`/api/test-cases/${one.body.testCase.id}`, { expectedOutput: 'x\r\ny' });
    expect(patched.body.testCase.expectedOutput).toBe('x\ny');
    const file = JSON.parse((await teacher.get(`/api/tasks/${taskId}/export`)).text);
    file.tasks[0].testCases[0].input = 'p\r\nq';
    const imported = await teacher.post(`/api/exams/${exam.examId}/tasks/import`, file);
    expect(imported.body.tasks[0].testCases[0].input).toBe('p\nq');
  });
});

describe('several test cases at once', () => {
  it('replaces, deletes and switches the chosen ones, only within the task', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false, tasks: [{ language: 'JAVA' }, {}] });
    const [task, other] = exam.tasks;
    const url = `/api/tasks/${task.id}/test-cases`;
    const inputs = (res: { body: { testCases: { input: string; order: number }[] } }) =>
      res.body.testCases.map((tc) => [tc.order, tc.input]);

    const cases = ['a', 'b', 'c', 'd'].map((input) => ({ input, expectedOutput: input }));
    const replaced = await teacher.post(`${url}/bulk`, { cases, replace: true });
    expect(inputs(replaced)).toEqual([[0, 'a'], [1, 'b'], [2, 'c'], [3, 'd']]);
    const ids = replaced.body.testCases.map((tc: { id: string }) => tc.id);

    const samples = await teacher.post(`${url}/bulk-sample`, { ids: [ids[1], other.testCaseIds[0]], isSample: true });
    expect(samples.body.testCases.map((tc: { isSample: boolean }) => tc.isSample)).toEqual([false, true, false, false]);

    const left = await teacher.post(`${url}/bulk-delete`, { ids: [ids[0], ids[2], other.testCaseIds[0]] });
    expect(inputs(left)).toEqual([[0, 'b'], [1, 'd']]);
    expect((await teacher.get(`/api/tasks/${other.id}`)).body.task.testCases).toHaveLength(2);
    expect((await teacher.post(`${url}/bulk-delete`, { ids: [] })).status).toBe(400);

    // Limits come along; a refused batch leaves the old test cases.
    const limited = { input: 'x', expectedOutput: 'x', timeLimitMs: 5000, memoryLimitMb: 64 };
    const appended = await teacher.post(`${url}/bulk`, { cases: [limited] });
    expect(appended.body.testCases.at(-1)).toMatchObject({ order: 2, timeLimitMs: 5000, memoryLimitMb: 64 });
    const tooBig = { input: 'z'.repeat(1_600_000), expectedOutput: '' };
    expect((await teacher.post(`${url}/bulk`, { cases: [tooBig], replace: true })).status).toBe(400);
    const detail = (await teacher.get(`/api/tasks/${task.id}`)).body.task;
    expect(detail.testCases).toHaveLength(3);
    expect(detail.siblings.map((t: { id: string }) => t.id)).toEqual([task.id, other.id]);
  });
});

describe('Java test-case limits (judge/runner/shared/limits.js)', () => {
  it('the API accepts limits within [min, max] and rejects others; new cases get the default', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false, tasks: [{ language: 'JAVA' }] });
    const taskId = exam.tasks[0].id;
    const add = (extra: object) =>
      teacher.post(`/api/tasks/${taskId}/test-cases`, { input: '1', expectedOutput: '1', order: 9, ...extra });

    const created = await add({});
    expect(created.status).toBe(201);
    expect(created.body.testCase).toMatchObject({
      timeLimitMs: JAVA_TIME_LIMIT_MS.default,
      memoryLimitMb: JAVA_MEMORY_LIMIT_MB.default,
    });
    expect((await add({ memoryLimitMb: JAVA_MEMORY_LIMIT_MB.max })).status).toBe(201);
    expect((await add({ memoryLimitMb: JAVA_MEMORY_LIMIT_MB.max + 1 })).status).toBe(400);
    expect((await add({ memoryLimitMb: JAVA_MEMORY_LIMIT_MB.min - 1 })).status).toBe(400);
    expect((await add({ timeLimitMs: JAVA_TIME_LIMIT_MS.max + 1 })).status).toBe(400);

    const id = created.body.testCase.id;
    expect((await teacher.patch(`/api/test-cases/${id}`, { memoryLimitMb: 512 })).status).toBe(400);
    expect((await teacher.patch(`/api/test-cases/${id}`, { timeLimitMs: 50 })).status).toBe(400);
    expect((await teacher.patch(`/api/test-cases/${id}`, { memoryLimitMb: 64 })).body.testCase.memoryLimitMb).toBe(64);
  });

  it('an imported file’s limits are clamped into range instead of rejected', async () => {
    const { client: teacher } = await signupTeacher();
    const src = await createExam(teacher, { publish: false, tasks: [{ language: 'JAVA' }] });
    const file = JSON.parse((await teacher.get(`/api/tasks/${src.tasks[0].id}/export`)).text);
    file.tasks[0].testCases[0].memoryLimitMb = 512; // e.g. exported before the limit was lowered
    file.tasks[0].testCases[0].timeLimitMs = 60_000;
    const imported = await teacher.post(`/api/exams/${src.examId}/tasks/import`, file);
    expect(imported.status).toBe(201);
    expect(imported.body.tasks[0].testCases[0]).toMatchObject({
      memoryLimitMb: JAVA_MEMORY_LIMIT_MB.max,
      timeLimitMs: JAVA_TIME_LIMIT_MS.max,
    });
  });
});

describe('export / import', () => {
  it('round-trips a task into another exam, always arriving private', async () => {
    const { client: teacher } = await signupTeacher();
    const src = await createExam(teacher, {
      publish: false,
      tasks: [{ title: '輸出元', language: 'PYTHON', points: 7, cases: [['1', '2', true], ['3', '4', false]] }],
    });
    const taskId = src.tasks[0].id;
    await teacher.patch(`/api/tasks/${taskId}`, {
      tags: ['共有'],
      isPublic: true,
      comparisonMode: 'FLOAT',
      floatTolerance: 0.01,
      allowPartialCredit: true,
      aiHintEnabled: true,
      aiHintMaxStage: 2,
    });
    await teacher.put(`/api/tasks/${taskId}/solutions/python`, { code: 'print(2)' });

    const exported = await teacher.get(`/api/tasks/${taskId}/export`);
    expect(exported.status).toBe(200);
    expect(exported.headers.get('content-disposition')).toContain('attachment');
    const file = JSON.parse(exported.text);
    expect(file.format).toBe('wasm-exam-task/v1');
    expect(file.tasks).toHaveLength(1);

    const dest = await createExam(teacher, { publish: false, tasks: [{ title: '既存' }] });
    const imported = await teacher.post(`/api/exams/${dest.examId}/tasks/import`, file);
    expect(imported.status).toBe(201);
    const t = imported.body.tasks[0];
    expect(t).toMatchObject({
      examId: dest.examId,
      order: 1,
      title: '輸出元',
      language: 'PYTHON',
      points: 7,
      comparisonMode: 'FLOAT',
      floatTolerance: 0.01,
      allowPartialCredit: true,
      aiHintEnabled: true,
      aiHintMaxStage: 2,
      tags: ['共有'],
      isPublic: false, // never inherits the source's public flag
    });
    expect(t.testCases.map((tc: { input: string; isSample: boolean }) => [tc.input, tc.isSample])).toEqual([
      ['1', true],
      ['3', false],
    ]);
    expect(t.solutions).toEqual([expect.objectContaining({ language: 'PYTHON', code: 'print(2)' })]);
  });

  it('rejects a malformed file and one with duplicate solution languages', async () => {
    const { client: teacher } = await signupTeacher();
    const dest = await createExam(teacher, { publish: false });
    expect((await teacher.post(`/api/exams/${dest.examId}/tasks/import`, { format: 'nope', tasks: [] })).status).toBe(400);

    const exported = JSON.parse((await teacher.get(`/api/tasks/${dest.tasks[0].id}/export`)).text);
    exported.tasks[0].solutions = [
      { language: 'JS', code: 'a' },
      { language: 'JS', code: 'b' },
    ];
    expect((await teacher.post(`/api/exams/${dest.examId}/tasks/import`, exported)).status).toBe(400);
    expect(await count('tasks', { examId: dest.examId })).toBe(1);
  });

  it('round-trips a full exam via export/import, private and unscheduled when the teacher says so', async () => {
    const { client: teacher } = await signupTeacher();
    const src = await createExam(teacher, {
      title: '期末試験2026',
      maxAttempts: 2,
      opensAt: new Date(Date.now() + 3600_000).toISOString(),
      closesAt: new Date(Date.now() + 7200_000).toISOString(),
      tasks: [
        {
          title: '問題A',
          language: 'PYTHON',
          points: 40,
          cases: [
            ['1 2', '3', true],
            ['10 20', '30', false],
          ],
        },
        {
          title: '問題B',
          language: 'JS',
          points: 60,
          cases: [['hello', 'HELLO', true]],
        },
      ],
    });
    await teacher.patch(`/api/exams/${src.examId}`, {
      description: '全2問です。',
      defaultLanguage: 'PYTHON',
    });
    await teacher.patch(`/api/tasks/${src.tasks[0].id}`, {
      statementMarkdown: '![図](/uploads/sample-diagram.png)\n2数の和を求めよ。',
      tags: ['基礎', '算術'],
      isPublic: true,
      allowPartialCredit: true,
    });
    await teacher.put(`/api/tasks/${src.tasks[0].id}/solutions/python`, {
      code: 'print(sum(map(int, input().split())))',
    });
    await teacher.put(`/api/tasks/${src.tasks[1].id}/solutions/js`, {
      code: 'print(readline().toUpperCase());',
    });

    const exported = await teacher.get(`/api/exams/${src.examId}/export`);
    expect(exported.status).toBe(200);
    expect(exported.headers.get('content-disposition')).toContain('attachment');
    const file = JSON.parse(exported.text);
    expect(file.format).toBe('wasm-exam/v2');
    expect(file.exams[0].exam).toMatchObject({
      title: '期末試験2026',
      description: '全2問です。',
      mode: 'EXAM',
      timeLimitMinutes: 60,
      maxAttempts: 2,
      defaultLanguage: 'PYTHON',
    });
    expect(file.exams[0].tasks).toHaveLength(2);

    const imported = await importFile(teacher, file);
    expect(imported.status).toBe(201);
    expect(imported.body.missingImages).toBe(1);
    expect(imported.body.exams[0]).toMatchObject({
      title: '期末試験2026',
      status: 'DRAFT',
      taskCount: 2,
    });

    const newExam = await examWithTasks(imported.body.exams[0].id);
    expect(newExam).toMatchObject({
      title: '期末試験2026',
      description: '全2問です。',
      mode: 'EXAM',
      status: 'DRAFT',
      timeLimitMinutes: 60,
      maxAttempts: 2,
      defaultLanguage: 'PYTHON',
      opensAt: null,
      closesAt: null,
      courseId: null,
    });
    expect(newExam.tasks).toHaveLength(2);
    expect(newExam.tasks[0]).toMatchObject({
      order: 0,
      title: '問題A',
      language: 'PYTHON',
      points: 40,
      tags: ['基礎', '算術'],
      isPublic: false,
      allowPartialCredit: true,
    });
    expect(newExam.tasks[0].testCases.map((tc) => [tc.input, tc.expectedOutput, tc.isSample])).toEqual([
      ['1 2', '3', true],
      ['10 20', '30', false],
    ]);
    expect(newExam.tasks[0].solutions).toEqual([
      expect.objectContaining({ language: 'PYTHON', code: 'print(sum(map(int, input().split())))' }),
    ]);
    expect(newExam.tasks[1].isPublic).toBe(false);
    expect(newExam.tasks[1].solutions).toEqual([
      expect.objectContaining({ language: 'JS', code: 'print(readline().toUpperCase());' }),
    ]);
  });

  it('says where a file is wrong, and when it is the other kind of file', async () => {
    const { client: teacher } = await signupTeacher();
    const { examId } = await createExam(teacher, { publish: false, tasks: [{ title: 'A' }] });
    const file = (await teacher.get(`/api/exams/${examId}/export`)).body;
    const asTasks = await teacher.post(`/api/exams/${examId}/tasks/import`, file);
    expect(asTasks.status).toBe(400);
    expect(asTasks.body.error).toContain('試験・演習のファイル');
    file.exams[0].tasks[0].testCases[1].input = 5;
    const broken = await importFile(teacher, file);
    expect(broken.body.error).toContain('1件目の試験・演習の1問目のテストケース2：入力（input）');
  });

  it('rejects a malformed exam import file without creating an exam', async () => {
    const { client: teacher } = await signupTeacher();
    const before = await count('exams');
    expect((await importFile(teacher, { format: 'wrong', exam: {}, tasks: [] })).status).toBe(400);
    expect(await count('exams')).toBe(before);
  });
});

describe('sample exam / practice sets (作問サポート)', () => {
  it('creates a DRAFT sample exam with tasks, test cases and solutions in the chosen language', async () => {
    const { client: teacher } = await signupTeacher();
    const res = await teacher.post('/api/exams/samples', { mode: 'EXAM', language: 'PYTHON' });
    expect(res.status).toBe(201);
    expect(res.body.exam).toMatchObject({ mode: 'EXAM', status: 'DRAFT', timeLimitMinutes: 90, taskCount: 8 });

    const exam = await examWithTasks(res.body.exam.id);
    expect(exam.title).toContain('Python');
    expect(exam.defaultLanguage).toBe('PYTHON');
    expect(exam.maxAttempts).toBe(1);
    expect(exam.opensAt).toBeNull();
    expect(exam.courseId).toBeNull();
    for (const t of exam.tasks) {
      expect(t.language).toBe('PYTHON');
      expect(t.isPublic).toBe(false);
      expect(t.aiHintEnabled).toBe(false);
      expect(t.testCases.some((tc) => tc.isSample)).toBe(true);
      expect(t.testCases.some((tc) => !tc.isSample)).toBe(true);
      expect(t.solutions.map((s) => s.language)).toEqual(['PYTHON']);
    }
    // The publish check finds nothing blocking.
    const check = await teacher.get(`/api/exams/${exam.id}/publish-check`);
    expect(check.body.issues.filter((i: { level: string }) => i.level === 'error')).toEqual([]);
  });

  it('creates a practice set with AI hints enabled and no time limit', async () => {
    const { client: teacher } = await signupTeacher();
    const res = await teacher.post('/api/exams/samples', { mode: 'PRACTICE', language: 'JAVA' });
    expect(res.status).toBe(201);
    expect(res.body.exam).toMatchObject({ mode: 'PRACTICE', status: 'DRAFT', timeLimitMinutes: null });
    const tasks = await all('tasks', { examId: res.body.exam.id });
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((t) => t.language === 'JAVA' && t.aiHintEnabled)).toBe(true);
    // The task editor learns the mode (AI hints are a practice-only setting).
    expect((await teacher.get(`/api/tasks/${tasks[0].id}`)).body.task.examMode).toBe('PRACTICE');
  });

  it('creates the file sets, in the languages that can have files only', async () => {
    const { client: teacher } = await signupTeacher();
    for (const mode of ['EXAM', 'PRACTICE']) {
      const res = await teacher.post('/api/exams/samples', { mode, language: 'C', content: 'FILES' });
      expect(res.status).toBe(201);
      const exam = await examWithTasks(res.body.exam.id);
      expect(exam.title).toContain('ファイルの読み書き（C）');
      expect(exam.tasks).toHaveLength(5);
      for (const t of exam.tasks) {
        for (const tc of t.testCases) expect([taskFilesProblem(tc.files), taskFilesProblem(tc.expectedFiles)]).toEqual([null, null]);
        expect(t.testCases.every((tc) => tc.expectedFiles.length > 0)).toBe(true);
      }
      // Nothing to correct but the pending 検証 of the solutions.
      const { issues } = (await teacher.get(`/api/exams/${exam.id}/publish-check`)).body;
      expect(issues.filter((i: { message: string }) => !/検証していない|judge/.test(i.message))).toEqual([]);
    }
    const refused = await teacher.post('/api/exams/samples', { mode: 'EXAM', language: 'JS', content: 'FILES' });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain('C・Java・Python');
    expect((await teacher.post('/api/exams/samples', { mode: 'EXAM', language: 'C', content: 'X' })).status).toBe(400);
    expect(await count('exams')).toBe(2);
  });

  it('rejects a bad request and is teacher-only', async () => {
    const { client: teacher } = await signupTeacher();
    expect((await teacher.post('/api/exams/samples', { mode: 'EXAM' })).status).toBe(400);
    expect((await teacher.post('/api/exams/samples', { mode: 'QUIZ', language: 'C' })).status).toBe(400);
    const { client: student } = await signup('s001');
    expect((await student.post('/api/exams/samples', { mode: 'EXAM', language: 'C' })).status).toBe(403);
    expect(await count('exams')).toBe(0);
  });
});

describe('exam settings update (PATCH)', () => {
  it('an EXAM can’t be left without a time limit, including when switching from PRACTICE', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false });
    const practice = await createExam(teacher, { mode: 'PRACTICE', publish: false });

    expect((await teacher.patch(`/api/exams/${exam.examId}`, { timeLimitMinutes: null })).status).toBe(400);
    expect((await teacher.patch(`/api/exams/${practice.examId}`, { mode: 'EXAM' })).status).toBe(400);
    const switched = await teacher.patch(`/api/exams/${practice.examId}`, { mode: 'EXAM', timeLimitMinutes: 45 });
    expect(switched.status).toBe(200);
    expect(switched.body.exam).toMatchObject({ mode: 'EXAM', timeLimitMinutes: 45 });
    expect((await teacher.patch(`/api/exams/${exam.examId}`, { title: '改題' })).status).toBe(200);
  });

  it('refuses switching EXAM ↔ PRACTICE once students have attempts or submissions', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const exam = await createExam(teacher);
    await student.post(`/api/student/exams/${exam.examId}/attempts`);
    const res = await teacher.patch(`/api/exams/${exam.examId}`, { mode: 'PRACTICE', timeLimitMinutes: null });
    expect(res.status).toBe(409);
    expect((await one('exams', { id: exam.examId })).mode).toBe('EXAM');

    const practice = await createExam(teacher, { mode: 'PRACTICE' });
    await student.post(`/api/student/exams/${exam.examId}/submit`);
    await student.post(`/api/student/practice/tasks/${practice.tasks[0].id}/submit`, {
      code: 'x',
      compileFailed: false,
      outcomes: outcomes(practice.tasks[0].testCaseIds, 'x'),
    });
    expect(await count('practice_submissions')).toBe(1);
    const res2 = await teacher.patch(`/api/exams/${practice.examId}`, { mode: 'EXAM', timeLimitMinutes: 30 });
    expect(res2.status).toBe(409);
  });

  it('publish check flags an EXAM stored without a time limit', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false });
    await update('exams', { id: exam.examId }, { timeLimitMinutes: null });
    const issues = (await teacher.get(`/api/exams/${exam.examId}/publish-check`)).body.issues;
    expect(issues).toContainEqual({ level: 'error', message: '制限時間が設定されていません。' });
  });
});

describe('publish check: the solution’s last verification', () => {
  it('reports an unverified, outdated or failing solution, and a starter that already solves it', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, {
      publish: false,
      tasks: [{ language: 'JS', cases: [['1', '1', true], ['2', '2', false]] }],
    });
    const { id: taskId, testCaseIds } = exam.tasks[0];
    const messages = async () =>
      (await teacher.get(`/api/exams/${exam.examId}/publish-check`)).body.issues.map(
        (i: { message: string }) => i.message,
      ) as string[];
    const has = async (text: string) => (await messages()).some((m) => m.includes(text));
    const code = 'print(readline());';
    const task = (await teacher.get(`/api/tasks/${taskId}`)).body.task;
    const reportCases = (passed: boolean[]) =>
      testCaseIds.map((id: string, i: number) => ({ id, input: `${i + 1}`, expectedOutput: `${i + 1}`, passed: passed[i] }));
    const report = (passed: boolean[], over: object = {}) =>
      teacher.post(`/api/tasks/${taskId}/solution-check-result`, {
        code,
        comparisonMode: task.comparisonMode,
        floatTolerance: task.floatTolerance,
        cases: reportCases(passed),
        ...over,
      });
    const unverified = '検証していない問題があります（問題1）';

    expect((await report([true, true])).body.recorded).toBe(false);
    await teacher.put(`/api/tasks/${taskId}/solutions/js`, { code });
    expect(await has(unverified)).toBe(true);
    // Not what is saved.
    expect((await report([true, true], { code: 'x' })).body.recorded).toBe(false);
    expect((await report([true, true], { cases: reportCases([true, true]).slice(1) })).body.recorded).toBe(false);

    expect((await report([true, false])).body.recorded).toBe(true);
    expect(await has(unverified)).toBe(false);
    expect(await has('テストケース 2 件のうち 1 件で正解になりませんでした')).toBe(true);
    await report([true, true]);
    expect(await has('正解になりませんでした')).toBe(false);

    // Neither the title nor the order matters; the content does.
    await teacher.patch(`/api/tasks/${taskId}`, { title: '改題' });
    await teacher.patch(`/api/test-cases/${testCaseIds[0]}`, { order: 5 });
    expect(await has(unverified)).toBe(false);
    await teacher.patch(`/api/test-cases/${testCaseIds[0]}`, { expectedOutput: '9' });
    expect(await has(unverified)).toBe(true);
    // Checked against the expected output as it was before.
    expect((await report([true, true])).body.recorded).toBe(false);

    await teacher.patch(`/api/tasks/${taskId}`, { starterCode: `${code}\n` });
    expect(await has('初期コードが解答例と同じ')).toBe(true);
    expect(await has('すべてサンプル')).toBe(false);
    await teacher.patch(`/api/test-cases/${testCaseIds[1]}`, { isSample: true });
    expect(await has('すべてサンプル')).toBe(true);
  });

  it('only an editor records one', async () => {
    const { t1, t2 } = await twoTeachers();
    const exam = await createExam(t1, { publish: false });
    const res = await t2.post(`/api/tasks/${exam.tasks[0].id}/solution-check-result`, {});
    expect(res.status).toBe(403);
  });
});

describe('publish check: output limit', () => {
  it('errors on an expected output past the shared output limit', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, {
      publish: false,
      tasks: [{ cases: [['', 'x'.repeat(OUTPUT_LIMIT_BYTES + 1), true]] }],
    });
    const issues = (await teacher.get(`/api/exams/${exam.examId}/publish-check`)).body.issues;
    expect(issues.some((i: { level: string; message: string }) => i.level === 'error' && i.message.includes('KB を超える'))).toBe(true);
  });
});

describe('size limits shared with the judge', () => {
  it('refuses test inputs the judge would refuse, and reports ones already stored', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false, tasks: [{}] });
    const taskId = exam.tasks[0].id;
    const url = `/api/tasks/${taskId}/test-cases`;
    const half = 'x'.repeat(MAX_TASK_INPUT_BYTES / 2);
    const first = await teacher.post(url, { input: half, expectedOutput: '1' });
    expect(first.status).toBe(201);
    expect((await teacher.post(url, { input: half, expectedOutput: '1' })).status).toBe(400);
    expect((await teacher.post(`${url}/bulk`, { cases: [{ input: half, expectedOutput: '1' }] })).status).toBe(400);
    const id = first.body.testCase.id;
    expect((await teacher.patch(`/api/test-cases/${id}`, { input: half + half })).status).toBe(400);

    // Stored before the limit existed: reported, and may be made smaller.
    await sql`UPDATE test_cases SET input = ${half + half + half} WHERE id = ${id}`;
    const issues = (await teacher.get(`/api/exams/${exam.examId}/publish-check`)).body.issues;
    expect(issues.some((i: { level: string; message: string }) => i.level === 'error' && i.message.includes('入力が大きすぎて'))).toBe(true);
    expect((await teacher.patch(`/api/test-cases/${id}`, { input: half + half })).status).toBe(200);
  });

  it('limits a draft in bytes, not characters', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { examId, tasks } = await createExam(teacher);
    await student.post(`/api/student/exams/${examId}/attempts`);
    const save = (code: string) => student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(code));
    expect((await save('x'.repeat(MAX_CODE_BYTES))).status).toBe(200);
    const res = await save('あ'.repeat(MAX_CODE_BYTES / 2));
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('コードが大きすぎます');
  });
});

describe('exam duplication', () => {
  it('copies metadata + every task, but resets to DRAFT and clears the schedule', async () => {
    const { client: teacher } = await signupTeacher();
    const src = await createExam(teacher, {
      title: '中間試験',
      maxAttempts: 3,
      opensAt: new Date(Date.now() + 3600_000).toISOString(),
      closesAt: new Date(Date.now() + 7200_000).toISOString(),
      tasks: [{ title: 'Q1' }, { title: 'Q2' }],
    });
    const res = await teacher.post(`/api/exams/${src.examId}/duplicate`);
    expect(res.status).toBe(201);
    const copyId: string = res.body.exam.id;
    const copy = await examWithTasks(copyId);
    expect(copy).toMatchObject({
      title: '中間試験（コピー）',
      status: 'DRAFT',
      maxAttempts: 3,
      timeLimitMinutes: 60,
      opensAt: null,
      closesAt: null,
    });
    expect(copy.tasks.map((t) => t.title)).toEqual(['Q1', 'Q2']);
    expect(copy.tasks.every((t) => t.testCases.length === 2)).toBe(true);
  });

  it('can copy a timed exam as an untimed practice set (演習として複製)', async () => {
    const { client: teacher } = await signupTeacher();
    const src = await createExam(teacher, { title: '期末試験', maxAttempts: 2, tasks: [{ title: 'Q1' }] });
    const res = await teacher.post(`/api/exams/${src.examId}/duplicate`, { as: 'PRACTICE' });
    expect(res.status).toBe(201);
    const copy = await examWithTasks(res.body.exam.id);
    expect(copy).toMatchObject({
      title: '期末試験（演習）',
      mode: 'PRACTICE',
      status: 'DRAFT',
      timeLimitMinutes: null,
      maxAttempts: null,
    });
    expect(copy.tasks[0].testCases).toHaveLength(2);
    // The source exam is unchanged; a practice set can't be converted again, and junk is rejected.
    expect(await one('exams', { id: src.examId })).toMatchObject({ mode: 'EXAM' });
    expect((await teacher.post(`/api/exams/${copy.id}/duplicate`, { as: 'PRACTICE' })).status).toBe(400);
    expect((await teacher.post(`/api/exams/${src.examId}/duplicate`, { as: 'EXAM' })).status).toBe(400);
  });
});

describe('publish check', () => {
  it('flags each task problem separately and attaches taskId', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, {
      publish: false,
      tasks: [
        { title: 'OK' },
        { title: 'サンプルなし', points: 0, cases: [['1', '1', false]] },
        { title: 'ケースなし', cases: [['1', '1', true]] },
        { title: '期待値なし', cases: [['1', '', true]] },
        { title: '数値でない', cases: [['1', 'abc', true]] },
      ],
    });
    const [ok, noSample, noCases, emptyExpected, floatTask] = exam.tasks;
    // 'OK' gets a statement and a solution so it has no task-level issues.
    await teacher.patch(`/api/tasks/${ok.id}`, { statementMarkdown: '2数の和を出力せよ。' });
    await teacher.put(`/api/tasks/${ok.id}/solutions/js`, { code: 'print(3);' });
    // The only test case of 'ケースなし' is deleted (also exercises the DELETE route).
    expect((await teacher.delete(`/api/test-cases/${noCases.testCaseIds[0]}`)).status).toBe(204);
    await teacher.patch(`/api/tasks/${floatTask.id}`, { comparisonMode: 'FLOAT' });

    const res = await teacher.get(`/api/exams/${exam.examId}/publish-check`);
    expect(res.status).toBe(200);
    const issues: Array<{ level: string; message: string; taskId?: string }> = res.body.issues;
    const has = (taskId: string, level: string, text: string) =>
      issues.some((i) => i.taskId === taskId && i.level === level && i.message.includes(text));

    expect(issues.some((i) => i.taskId === ok.id)).toBe(false);
    expect(has(noSample.id, 'warn', 'サンプルテストケースがありません')).toBe(true);
    expect(has(noSample.id, 'warn', '配点が0点')).toBe(true);
    expect(has(noCases.id, 'error', 'テストケースがありません')).toBe(true);
    expect(has(emptyExpected.id, 'warn', '期待される出力が空')).toBe(true);
    expect(has(floatTask.id, 'warn', '数値を含まない期待出力')).toBe(true);
    // A non-zero total: no exam-level 0-point warning.
    expect(issues.some((i) => !i.taskId && i.message.includes('合計配点が0点'))).toBe(false);
  });

  it('flags an exam with no tasks, a zero total, and a bad scheduling window', async () => {
    const { client: teacher } = await signupTeacher();
    const empty = await createExam(teacher, { publish: false, tasks: [] });
    const emptyIssues: Array<{ level: string; message: string }> = (
      await teacher.get(`/api/exams/${empty.examId}/publish-check`)
    ).body.issues;
    expect(emptyIssues.some((i) => i.level === 'error' && i.message.includes('問題が1つも登録されていません'))).toBe(true);

    const zero = await createExam(teacher, { publish: false, tasks: [{ points: 0 }] });
    const zeroIssues: Array<{ level: string; message: string }> = (
      await teacher.get(`/api/exams/${zero.examId}/publish-check`)
    ).body.issues;
    expect(zeroIssues.some((i) => i.message.includes('合計配点が0点'))).toBe(true);

    const window = async (opensAt: string, closesAt: string) => {
      const e = await createExam(teacher, { publish: false, opensAt, closesAt });
      return (await teacher.get(`/api/exams/${e.examId}/publish-check`)).body.issues as Array<{
        level: string;
        message: string;
      }>;
    };
    const now = Date.now();
    const reversed = await window(new Date(now + 7200_000).toISOString(), new Date(now + 3600_000).toISOString());
    const past = await window(new Date(now - 7200_000).toISOString(), new Date(now - 3600_000).toISOString());
    const fine = await window(new Date(now + 3600_000).toISOString(), new Date(now + 7200_000).toISOString());
    const scheduleIssue = (list: Array<{ message: string }>) =>
      list.filter((i) => /終了日時|締切|受験期間|過去/.test(i.message));
    expect(scheduleIssue(reversed).length).toBeGreaterThan(0);
    expect(scheduleIssue(past).length).toBeGreaterThan(0);
    expect(scheduleIssue(fine)).toEqual([]);
  });

  it('warns on missing solution, empty statement, duplicate inputs, and errors on missing /uploads images', async () => {
    const { client: teacher } = await signupTeacher();
    const PNG = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    const uploaded = await teacher.upload('/api/uploads', PNG, 'image/png');
    expect(uploaded.status).toBe(201);
    const existingUrl: string = uploaded.body.url;

    const exam = await createExam(teacher, {
      mode: 'PRACTICE',
      publish: false,
      tasks: [
        {
          title: '不備あり',
          language: 'PYTHON',
          cases: [
            ['1 2', '3', true],
            ['1 2', '3', false],
          ],
        },
        {
          title: '画像あり',
          language: 'JS',
          cases: [['1', '1', true]],
        },
      ],
    });
    const [badTask, imgTask] = exam.tasks;
    // Give badTask a solution in a *different* language (JS != PYTHON) so PYTHON is still missing.
    await teacher.put(`/api/tasks/${badTask.id}/solutions/js`, { code: 'print(1)' });
    // Give imgTask a valid statement with one existing image and one missing image, plus a JS solution.
    await teacher.patch(`/api/tasks/${imgTask.id}`, {
      statementMarkdown: `図1: ![](${existingUrl})\n図2: ![欠損](/uploads/nonexistent-file.png)\n図3: ![不正](/uploads/../secret.png)`,
    });
    await teacher.put(`/api/tasks/${imgTask.id}/solutions/js`, { code: 'print(1)' });

    const res = await teacher.get(`/api/exams/${exam.examId}/publish-check`);
    expect(res.status).toBe(200);
    const issues: Array<{ level: string; message: string; taskId?: string }> = res.body.issues;

    const badIssues = issues.filter((i) => i.taskId === badTask.id);
    expect(badIssues.some((i) => i.level === 'warn' && i.message.includes('問題文が空'))).toBe(true);
    expect(badIssues.some((i) => i.level === 'warn' && i.message.includes('解答例が登録されていません'))).toBe(true);
    expect(badIssues.some((i) => i.level === 'warn' && i.message.includes('入力が重複'))).toBe(true);

    const imgIssues = issues.filter((i) => i.taskId === imgTask.id);
    expect(imgIssues.some((i) => i.message.includes(existingUrl))).toBe(false);
    expect(imgIssues.some((i) => i.level === 'error' && i.message.includes('nonexistent-file.png'))).toBe(true);
    expect(imgIssues.some((i) => i.level === 'error' && i.message.includes('../secret.png'))).toBe(true);
  });
});

describe('with a judge configured', () => {
  it('the publish check has no error for C and Java tasks', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false, tasks: [{ language: 'C' }, { language: 'JAVA' }] });
    const issues: Array<{ level: string; message: string }> = (
      await teacher.get(`/api/exams/${exam.examId}/publish-check`)
    ).body.issues;
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('check-solution is refused for a browser-executed language (and 404 for an unknown task)', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, { publish: false, tasks: [{ language: 'PYTHON' }] });
    expect((await teacher.post(`/api/tasks/${exam.tasks[0].id}/check-solution`, { code: 'print(3)' })).status).toBe(400);
    expect((await teacher.post('/api/tasks/nope/check-solution', { code: 'x' })).status).toBe(404);
  });
});

describe('verification bundle', () => {
  it('returns ordered tasks with test cases and matching-language solutionCode (teacher-only)', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, {
      publish: false,
      tasks: [
        { title: '問1', language: 'PYTHON', cases: [['1 2', '3', true], ['4 5', '9', false]] },
        { title: '問2', language: 'JS', cases: [['10', '20', true]] },
      ],
    });
    await teacher.put(`/api/tasks/${exam.tasks[0].id}/solutions/python`, { code: 'print(sum(map(int, input().split())))' });
    await teacher.put(`/api/tasks/${exam.tasks[0].id}/solutions/js`, { code: '// wrong language' });

    const res = await teacher.get(`/api/exams/${exam.examId}/verification-bundle`);
    expect(res.status).toBe(200);
    expect(res.body.tasks).toHaveLength(2);
    expect(res.body.tasks[0]).toMatchObject({
      id: exam.tasks[0].id,
      order: 0,
      title: '問1',
      language: 'PYTHON',
      comparisonMode: 'EXACT',
      solutionCode: 'print(sum(map(int, input().split())))',
    });
    expect(res.body.tasks[0].testCases).toHaveLength(2);
    expect(res.body.tasks[0].testCases[0]).toMatchObject({
      input: '1 2',
      expectedOutput: '3',
      isSample: true,
    });
    expect(res.body.tasks[1]).toMatchObject({
      id: exam.tasks[1].id,
      order: 1,
      title: '問2',
      language: 'JS',
      solutionCode: null,
    });

    // Non-teachers are rejected.
    const { client: student } = await signup('s001');
    expect((await student.get(`/api/exams/${exam.examId}/verification-bundle`)).status).toBe(403);
    // Unknown exam returns 404.
    expect((await teacher.get('/api/exams/nonexistent-id/verification-bundle')).status).toBe(404);
  });
});

describe('statement image upload', () => {
  const PNG = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);

  it('stores an image under a server-chosen name and serves it back byte-identical', async () => {
    const { client: teacher } = await signupTeacher();
    const res = await teacher.upload('/api/uploads', PNG, 'image/png');
    expect(res.status).toBe(201);
    expect(res.body.url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.png$/);
    const served = await fetch(getBaseUrl() + res.body.url);
    expect(served.status).toBe(200);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG);
  });

  it('rejects non-images, oversized files, an empty body, and non-teachers', async () => {
    const { client: teacher } = await signupTeacher();
    expect((await teacher.upload('/api/uploads', PNG, 'text/plain')).status).toBe(400);
    expect((await teacher.upload('/api/uploads', new Uint8Array(5 * 1024 * 1024 + 1), 'image/png')).status).toBe(400);
    expect((await teacher.upload('/api/uploads', new Uint8Array(0), 'image/png')).status).toBe(400);
    expect((await teacher.upload('/api/uploads')).status).toBe(400);
    const { client: student } = await signup('s001');
    expect((await student.upload('/api/uploads', PNG, 'image/png')).status).toBe(403);
  });
});
