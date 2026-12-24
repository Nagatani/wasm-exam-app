import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { createExam, resetDb, signup, signupTeacher, startServer, stopServer } from './helpers.ts';

// What 公開前チェック says about the grading settings and the audience, the
// 誤答例 (lib/wrongAnswers.ts), and the 操作履歴 of edits students notice.

before(startServer);
after(stopServer);
beforeEach(resetDb);

type Client = Awaited<ReturnType<typeof signupTeacher>>['client'];
type Case = [string, string, boolean];

const MARK = 'print(1) // 誤答例の目印';

async function issues(teacher: Client, examId: string): Promise<{ level: string; message: string }[]> {
  return (await teacher.get(`/api/exams/${examId}/publish-check`)).body.issues;
}
const history = async (teacher: Client, examId: string): Promise<{ action: string; detail: string }[]> =>
  (await teacher.get(`/api/admin/audit-logs?examId=${examId}`)).body.logs;

describe('公開前チェック', () => {
  it('warns about settings that grade wrongly', async () => {
    const { client: teacher } = await signupTeacher();
    const cases: Case[] = [['1', '0.5', true], ['2', '0.25', false]];
    const { examId, tasks } = await createExam(teacher, { publish: false, tasks: [{ cases, allowPartialCredit: true }] });
    const url = `/api/tasks/${tasks[0]!.id}`;
    const text = async () => (await issues(teacher, examId)).map((i) => i.message).join('\n');

    expect(await text()).toContain('比較方法が「数値許容誤差」ではありません');
    expect(await text()).toContain('部分点で 5 / 10 点');
    await teacher.patch(url, { statementMarkdown: '小数第2位まで出力してください。' });
    expect(await text()).not.toContain('比較方法が「数値許容誤差」ではありません');
    await teacher.patch(url, { comparisonMode: 'FLOAT', floatTolerance: 1 });
    expect(await text()).toContain('許容誤差（1）が大きく');
    await teacher.patch(url, { floatTolerance: 0.001, allowPartialCredit: false });
    expect(await text()).not.toContain('許容誤差（');
    expect(await text()).not.toContain('部分点で');

    await teacher.post(`${url}/test-cases/bulk`, {
      cases: [{ input: '1', expectedOutput: 'Yes' }, { input: '2', expectedOutput: 'Yes' }], replace: true,
    });
    expect(await text()).toContain('期待される出力がすべて同じ');
  });

  it('knows who gets it and whether the time fits', async () => {
    const { client: teacher } = await signupTeacher();
    const { course } = (await teacher.post('/api/courses', { name: 'A' })).body;
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    const { examId } = await createExam(teacher, {
      publish: false, courseId: course.id, timeLimitMinutes: 60, opensAt: at(60), closesAt: at(90),
    });
    const before = (await issues(teacher, examId)).map((i) => i.message).join('\n');
    expect(before).toContain('受講者がいない');
    expect(before).toContain('30 分しかなく');

    await signup('s001');
    await teacher.post(`/api/courses/${course.id}/enrollments`, { studentNumbers: ['s001'] });
    await teacher.patch(`/api/exams/${examId}`, { closesAt: at(180) });
    const fixed = (await issues(teacher, examId)).map((i) => i.message).join('\n');
    expect(fixed).not.toContain('受講者がいない');
    expect(fixed).not.toContain('分しかなく');
  });
});

describe('誤答例', () => {
  it('is saved, copied and exported for teachers, and never reaches a student', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { examId, tasks } = await createExam(teacher, { mode: 'PRACTICE' });
    const url = `/api/tasks/${tasks[0]!.id}`;
    const list = [{ note: '決め打ち', code: MARK }];
    const saved = await teacher.put(`${url}/wrong-answers`, { wrongAnswers: list, expected: [] });
    expect(saved.status).toBe(200);
    expect(saved.body.wrongAnswers[0]).toMatchObject(list[0]!);
    expect((await teacher.get(url)).body.task.wrongAnswers[0]).toMatchObject(list[0]!);

    // Someone else's change in between.
    expect((await teacher.put(`${url}/wrong-answers`, { wrongAnswers: [], expected: [] })).status).toBe(409);
    expect((await teacher.put(`${url}/wrong-answers`, { wrongAnswers: Array(6).fill(list[0]) })).status).toBe(400);
    expect((await teacher.put(`${url}/wrong-answers`, { wrongAnswers: [{ note: 'x', code: ' ' }] })).status).toBe(400);
    expect((await student.put(`${url}/wrong-answers`, { wrongAnswers: [] })).status).toBe(403);

    const copy = (await teacher.post(`${url}/duplicate`, {})).body.task;
    expect((await teacher.get(`/api/tasks/${copy.id}`)).body.task.wrongAnswers[0]).toMatchObject(list[0]!);
    const file = await teacher.get(`${url}/export`);
    expect(file.text).toContain('誤答例の目印');
    const imported = await teacher.post(`/api/exams/${examId}/tasks/import`, JSON.parse(file.text));
    expect(imported.status).toBe(201);
    const duplicate = (await teacher.post(`/api/exams/${examId}/duplicate`, {})).body.exam;
    const bundle = (await teacher.get(`/api/exams/${duplicate.id}/verification-bundle`)).body.tasks;
    expect(bundle).toHaveLength(3);
    for (const task of bundle) expect(task.wrongAnswers[0]).toMatchObject(list[0]!);

    for (const path of [`exams/${examId}`, `tasks/${tasks[0]!.id}`, `tasks/${tasks[0]!.id}/explanation`]) {
      expect((await student.get(`/api/student/practice/${path}`)).text).not.toContain('誤答例');
    }
  });
});

describe('操作履歴', () => {
  it('records edits once students may be affected, without the texts', async () => {
    const { client: teacher } = await signupTeacher();
    const { examId, tasks } = await createExam(teacher, { publish: false });
    const url = `/api/tasks/${tasks[0]!.id}`;
    await teacher.patch(url, { points: 20 });
    await teacher.patch(`/api/exams/${examId}`, { timeLimitMinutes: 45 });
    expect((await history(teacher, examId)).filter((l) => ['TASK_CHANGED', 'EXAM_SETTINGS'].includes(l.action))).toEqual([]);

    await teacher.patch(`/api/exams/${examId}`, { status: 'PUBLISHED' });
    await teacher.patch(url, { points: 30, statementMarkdown: '直した問題文' });
    await teacher.patch(`/api/exams/${examId}`, { timeLimitMinutes: 50, startCode: 'himitsu' });
    await teacher.post(`${url}/test-cases`, { input: '9', expectedOutput: '9' });
    await teacher.patch(`/api/test-cases/${tasks[0]!.testCaseIds[0]}`, { expectedOutput: '新しい出力' });
    // An unchanged value is no change.
    await teacher.patch(url, { points: 30 });

    const logs = await history(teacher, examId);
    const all = logs.map((l) => l.detail).join('\n');
    expect(logs.filter((l) => l.action === 'TASK_CHANGED')).toHaveLength(3);
    expect(logs.filter((l) => l.action === 'EXAM_SETTINGS')).toHaveLength(1);
    expect(all).toContain('配点 20点 → 30点');
    expect(all).toContain('制限時間 45分 → 50分');
    for (const text of ['直した問題文', 'himitsu', '新しい出力']) expect(all).not.toContain(text);
  });

  it('records a student leaving a course', async () => {
    const { client: teacher } = await signupTeacher();
    const { userId } = await signup('s001');
    const { course } = (await teacher.post('/api/courses', { name: 'A' })).body;
    await teacher.post(`/api/courses/${course.id}/enrollments`, { studentNumbers: ['s001'] });
    await teacher.delete(`/api/courses/${course.id}/enrollments/${userId}`);
    const { logs } = (await teacher.get('/api/admin/audit-logs')).body;
    expect(logs[0]).toMatchObject({ action: 'COURSE_UNENROLL' });
  });
});
