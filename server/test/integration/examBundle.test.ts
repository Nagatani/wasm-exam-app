import { after, before, beforeEach, describe, it } from 'node:test';
import { EXPORT_PARTS, IMPORT_PARTS } from '../../../shared/exportParts.js';
import { parsePortableExams } from '../../src/lib/taskPortable.ts';
import { expect } from '../expect.ts';
import {
  all, count, createExam, examWithTasks, importFile, one, resetDb, signup, signupTeacher, sql, startServer, stopServer, update,
} from './helpers.ts';

before(startServer);
after(stopServer);
beforeEach(resetDb);

const DATES = { opensAt: '2027-04-10T00:00:00.000Z', closesAt: '2027-04-10T03:00:00.000Z' };

async function setup() {
  const { client: teacher, userId } = await signupTeacher();
  const { course } = (await teacher.post('/api/courses', { name: 'プログラミング1', term: '2026前期' })).body;
  const exam = await createExam(teacher, { title: '中間試験', publish: false, tasks: [{ title: 'A' }, { title: 'B' }] });
  await teacher.patch(`/api/exams/${exam.examId}`, {
    description: '第1章から', timeLimitMinutes: 45, maxAttempts: null, ...DATES, courseId: course.id, defaultLanguage: 'PYTHON',
    status: 'PUBLISHED', resultsReleased: true, solutionsReleased: true, isTrial: true, editorCompletion: false,
    practiceDuringExam: true, shuffleTasks: true, scoresHeld: true, startCode: 'はじめ',
  });
  const [a, b] = exam.tasks;
  const { objectives } = (await teacher.put(`/api/exams/${exam.examId}/objectives`, { objectives: [{ unit: '入出力', description: '読める' }] })).body;
  await teacher.patch(`/api/tasks/${a.id}`, {
    statementMarkdown: '本文', starterCode: '// 始め', points: 7, comparisonMode: 'FLOAT', floatTolerance: 0.01, allowPartialCredit: true,
    tags: ['基礎'], isPublic: true, aiHintEnabled: true, aiHintMaxStage: 3, explanationMarkdown: '解説', solutionAfterSolved: true,
    objectiveId: objectives[0].id,
  });
  await teacher.patch(`/api/test-cases/${a.testCaseIds[0]}`, {
    files: [{ name: 'in.txt', content: '1\n' }], expectedFiles: [{ name: 'out/a.txt', content: '2\n' }],
  });
  await teacher.put(`/api/tasks/${a.id}/solutions/js`, { code: 'print(1)' });
  await teacher.put(`/api/tasks/${a.id}/wrong-answers`, { wrongAnswers: [{ note: '境界', code: 'print(2)' }] });
  const practice = await createExam(teacher, { title: '第1回演習', mode: 'PRACTICE' });
  await teacher.patch(`/api/exams/${practice.examId}`, { dueAt: DATES.closesAt, maxAttempts: null });
  return { teacher, userId, course, examId: exam.examId as string, practiceId: practice.examId as string, taskB: b };
}

const exportFile = async (teacher: Awaited<ReturnType<typeof setup>>['teacher'], examIds: string[]) => {
  const res = await teacher.post('/api/exams/export', { examIds });
  expect(res.status).toBe(200);
  return JSON.parse(res.text);
};

// Columns that are no input of the teacher's, or belong to this server.
const NOT_EXPORTED = {
  exams: ['id', 'createdById', 'createdAt', 'updatedAt', 'updatedById', 'publishedAt', 'returnedAt', 'courseId'],
  tasks: ['id', 'examId', 'order', 'createdAt', 'updatedById', 'originId', 'objectiveId', 'gradingChangedAt'],
  test_cases: ['id', 'taskId', 'updatedById'],
  exam_objectives: ['id', 'examId', 'order', 'createdAt', 'updatedAt'],
  wrong_answers: ['id', 'taskId', 'order'],
};

describe('exams in one file', () => {
  it('holds every setting: a new column is exported or named here', async () => {
    const { teacher, examId } = await setup();
    const { exams: [entry] } = await exportFile(teacher, [examId]);
    const written: Record<keyof typeof NOT_EXPORTED, object> = {
      exams: entry.exam, tasks: entry.tasks[0], test_cases: entry.tasks[0].testCases[0],
      exam_objectives: entry.objectives[0], wrong_answers: entry.tasks[0].wrongAnswers[0],
    };
    for (const [table, skipped] of Object.entries(NOT_EXPORTED) as [keyof typeof NOT_EXPORTED, string[]][]) {
      const columns = await sql<{ name: string }[]>`
        SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${table}`;
      const keys = Object.keys(written[table]);
      expect(columns.map((c) => c.name).filter((c) => !keys.includes(c) && !skipped.includes(c))).toEqual([]);
    }
  });

  it('comes back as it was, for several exams at once', async () => {
    const { teacher, course, examId, practiceId } = await setup();
    const file = await exportFile(teacher, [practiceId, examId, examId]);
    expect(file.exams.map((e: { exam: { title: string } }) => e.exam.title)).toEqual(['中間試験', '第1回演習']);
    expect(file.exams[0].exam.course).toEqual({ name: 'プログラミング1', term: '2026前期' });
    expect(JSON.stringify(file)).not.toContain('teacher01');

    const checked = await teacher.post('/api/exams/import/check', file);
    expect(checked.body.exams[0]).toMatchObject({ objectiveCount: 1, course: { name: 'プログラミング1' } });
    const res = await teacher.post('/api/exams/import', {
      file, publicTasks: true,
      exams: checked.body.exams.map((e: { settings: object }, index: number) => ({
        index, settings: { ...e.settings, courseId: index === 0 ? course.id : null },
      })),
    });
    expect([res.status, res.body.missingImages]).toEqual([201, 0]);
    const [exam, practice] = res.body.exams;
    expect(exam.courseName).toBe('プログラミング1');
    expect(practice.dueAt).toBe(DATES.closesAt);

    const again = await exportFile(teacher, [exam.id, practice.id]);
    expect(again).toEqual(file);
    expect(await count('audit_logs', { examId: exam.id, action: 'EXAM_STATUS' })).toBe(1);
  });

  it('takes only the chosen ones, with the settings changed on the way', async () => {
    const { teacher, examId, practiceId } = await setup();
    const file = await exportFile(teacher, [examId, practiceId]);
    const { exams } = (await teacher.post('/api/exams/import/check', file)).body;
    const before = await count('exams');
    const res = await teacher.post('/api/exams/import', {
      file,
      exams: [{ index: 0, settings: { ...exams[0].settings, title: '復習', mode: 'PRACTICE', status: 'DRAFT' } }],
    });
    expect(res.status).toBe(201);
    expect(await count('exams')).toBe(before + 1);
    // What practice has no use for is gone, and the tasks are private unless asked.
    const copy = await examWithTasks(res.body.exams[0].id);
    expect(copy).toMatchObject({
      title: '復習', mode: 'PRACTICE', timeLimitMinutes: null, maxAttempts: null, closesAt: null, startCode: null,
      scoresHeld: false, resultsReleased: false, solutionsReleased: false, isTrial: false, courseId: null,
    });
    expect(copy.opensAt!.toISOString()).toBe(DATES.opensAt);
    expect(copy.tasks.map((t) => t.isPublic)).toEqual([false, false]);
  });

  it('leaves out what the teacher takes out, each part on its own', async () => {
    const { teacher, examId } = await setup();
    const exported = async (parts?: string[]) => {
      const res = await teacher.post('/api/exams/export', { examIds: [examId], parts });
      expect(res.status).toBe(200);
      const file = JSON.parse(res.text);
      expect(parsePortableExams(file).success).toBe(true);
      return file.exams[0];
    };
    const whole = await exported();
    // What differs from the whole file, by key.
    const changed = (entry: typeof whole) => {
      const keys = (a: object, b: Record<string, unknown>) =>
        Object.entries(a).flatMap(([k, v]) => (JSON.stringify(v) === JSON.stringify(b[k]) ? [] : [k]));
      const objectives = JSON.stringify(entry.objectives) === JSON.stringify(whole.objectives) ? [] : ['objectives'];
      return [...keys(whole.exam, entry.exam), ...objectives, ...keys(whole.tasks[0], entry.tasks[0])];
    };
    const removes: Record<string, string[]> = {
      course: ['course'],
      schedule: ['opensAt', 'closesAt'],
      startCode: ['startCode'],
      release: ['status', 'scoresHeld', 'resultsReleased', 'solutionsReleased'],
      options: ['editorCompletion', 'practiceDuringExam', 'shuffleTasks', 'isTrial'],
      hiddenTests: ['testCases'],
      solutions: ['solutions'],
      wrongAnswers: ['wrongAnswers'],
      explanations: ['explanationMarkdown', 'solutionAfterSolved'],
      objectives: ['objectives', 'objectiveIndex'],
      aiHints: ['aiHintEnabled', 'aiHintMaxStage'],
      bank: ['tags', 'isPublic'],
      images: [],
    };
    for (const part of EXPORT_PARTS) {
      const entry = await exported(EXPORT_PARTS.filter((p) => p !== part));
      expect([part, ...changed(entry).sort()]).toEqual([part, ...removes[part]!.toSorted()]);
    }
    const least = await exported([]);
    expect(least.tasks[0].testCases.map((tc: { isSample: boolean }) => tc.isSample)).toEqual([true]);
    expect(least.exam).toMatchObject({ title: '中間試験', timeLimitMinutes: 45, maxAttempts: null, defaultLanguage: 'PYTHON' });
    expect((await teacher.post('/api/exams/export', { examIds: [examId], parts: ['nope'] })).status).toBe(400);
  });

  it('says what the file holds, and takes only the chosen parts of the tasks', async () => {
    const { teacher, examId, practiceId } = await setup();
    const file = await exportFile(teacher, [examId, practiceId]);
    const { exams } = (await teacher.post('/api/exams/import/check', file)).body;
    expect(exams[0].parts).toEqual([...IMPORT_PARTS]);
    // createExam()'s tasks have only a hidden test.
    expect(exams[1].parts).toEqual(['hiddenTests']);

    const settings = { ...exams[0].settings, status: 'DRAFT' };
    const take = async (parts?: string[]) => {
      const res = await teacher.post('/api/exams/import', { file, parts, publicTasks: true, exams: [{ index: 0, settings }] });
      expect(res.status).toBe(201);
      return (await exportFile(teacher, [res.body.exams[0].id])).exams[0];
    };
    const { exam: _, ...content } = file.exams[0];
    expect(await take()).toMatchObject(content);
    const least = await take([]);
    expect(least.objectives).toEqual([]);
    expect(least.tasks[0]).toMatchObject({
      statementMarkdown: '本文', starterCode: '// 始め', points: 7, solutions: [], wrongAnswers: [], explanationMarkdown: '',
      tags: [], isPublic: false, aiHintEnabled: false, objectiveIndex: null,
    });
    expect(least.tasks[0].testCases).toHaveLength(1);
    const wrong = await teacher.post('/api/exams/import', { file, parts: ['images'], exams: [{ index: 0, settings }] });
    expect(wrong.status).toBe(400);
  });

  it('is all or nothing, and says which exam is wrong', async () => {
    const { teacher, course, examId, practiceId } = await setup();
    const file = await exportFile(teacher, [examId, practiceId]);
    const { exams } = (await teacher.post('/api/exams/import/check', file)).body;
    const before = await count('exams');
    const send = (second: object, index = 1) =>
      teacher.post('/api/exams/import', {
        file, exams: [{ index: 0, settings: exams[0].settings }, { index, settings: { ...exams[1].settings, ...second } }],
      });
    expect((await send({ mode: 'EXAM' })).body.error).toBe('「第1回演習」：制限時間は1分以上で入力してください。');
    expect((await send({}, 0)).status).toBe(400);
    expect((await send({}, 2)).status).toBe(400);
    expect((await send({ courseId: 'nope' })).body.error).toContain('クラス');
    await update('courses', { id: course.id }, { archivedAt: new Date() });
    expect((await send({ courseId: course.id })).status).toBe(400);
    expect((await teacher.post('/api/exams/import', { file, exams: [] })).status).toBe(400);
    expect(await count('exams')).toBe(before);
  });

  it('refuses unknown exams and an empty choice, and students', async () => {
    const { teacher, examId } = await setup();
    expect((await teacher.post('/api/exams/export', { examIds: [examId, 'nope'] })).status).toBe(404);
    expect((await teacher.post('/api/exams/export', { examIds: [] })).status).toBe(400);
    const { client: student } = await signup('s001');
    expect((await student.post('/api/exams/export', { examIds: [examId] })).status).toBe(403);
    expect((await student.post('/api/exams/import/check', {})).status).toBe(403);
  });

  it('reads a file written by hand, and the former format', async () => {
    const { client: teacher } = await signupTeacher();
    const task = {
      title: 'T', statementMarkdown: '', language: 'JAVA', starterCode: null, points: 1, comparisonMode: 'EXACT', floatTolerance: 1e-6,
      allowPartialCredit: false, testCases: [{ input: 'b', expectedOutput: '1', isSample: true }, { input: 'a', expectedOutput: '2', isSample: false }], solutions: [],
    };
    const res = await importFile(teacher, { format: 'wasm-exam/v1', exam: { title: '以前の形式', timeLimitMinutes: 30 }, tasks: [task] });
    expect(res.status).toBe(201);
    const exam = await one('exams', { id: res.body.exams[0].id });
    expect(exam).toMatchObject({ title: '以前の形式', maxAttempts: 1, editorCompletion: true, scoresHeld: false });
    const [row] = await all('tasks', { examId: exam.id });
    expect((await all('test_cases', { taskId: row!.id }, 'order')).map((c) => [c.input, c.order, c.timeLimitMs])).toEqual([['b', 0, 2000], ['a', 1, 2000]]);
  });
});
