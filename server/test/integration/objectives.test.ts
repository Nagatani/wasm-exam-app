import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  all,
  createExam,
  one,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  type Client,
  importFile,
} from './helpers.ts';
import { SCAFFOLD_TODO_MARK } from '../../../shared/scaffold.js';

before(startServer);
after(stopServer);
beforeEach(resetDb);

// 学習のねらい (exam_objectives) and ねらいから問題枠を作る.

async function emptyExam(teacher: Client, mode: 'EXAM' | 'PRACTICE' = 'EXAM') {
  const { examId } = await createExam(teacher, { publish: false, mode, tasks: [] });
  return examId;
}

function scaffoldBody() {
  return {
    objectives: [
      {
        unit: '条件分岐',
        description: 'if 文で3通り以上に分岐できる',
        tasks: [
          { title: '【枠】条件分岐 1', statementMarkdown: `## 【問題】\n${SCAFFOLD_TODO_MARK}`, points: 10, tags: ['条件分岐'] },
          { title: '【枠】条件分岐 2', statementMarkdown: 'x', starterCode: 'int main(void){}', points: 20 },
        ],
      },
      { unit: '繰り返し', description: 'for 文で合計を求められる', tasks: [] },
    ],
  };
}

describe('objectives', () => {
  it('PUT replaces the list in order, keeps listed rows and unlinks tasks of removed ones', async () => {
    const { client: teacher } = await signupTeacher();
    const examId = await emptyExam(teacher);

    const first = await teacher.put(`/api/exams/${examId}/objectives`, {
      objectives: [
        { unit: '入出力', description: '整数を読み取れる' },
        { unit: '条件分岐', description: '  分岐できる  ' },
      ],
    });
    expect(first.status).toBe(200);
    const [a, b] = first.body.objectives;
    expect(b.description).toBe('分岐できる');

    const task = await teacher.post(`/api/exams/${examId}/tasks`, { order: 0, title: 't', language: 'C' });
    expect((await teacher.patch(`/api/tasks/${task.body.task.id}`, { objectiveId: a.id })).status).toBe(200);

    // Reorder (b first), drop a, add c.
    const second = await teacher.put(`/api/exams/${examId}/objectives`, {
      objectives: [
        { id: b.id, unit: '条件分岐', description: '分岐できる（改）' },
        { unit: '繰り返し', description: '繰り返せる' },
      ],
    });
    expect(second.status).toBe(200);
    expect(second.body.objectives.map((o: { description: string }) => o.description)).toEqual([
      '分岐できる（改）',
      '繰り返せる',
    ]);
    expect(second.body.objectives[0].id).toBe(b.id);
    expect((await one('tasks', { id: task.body.task.id }))!.objectiveId).toBe(null);

    const detail = await teacher.get(`/api/exams/${examId}`);
    expect(detail.body.exam.objectives).toHaveLength(2);
    const editor = await teacher.get(`/api/tasks/${task.body.task.id}`);
    expect(editor.body.task.objectives.map((o: { id: string }) => o.id)).toEqual(
      second.body.objectives.map((o: { id: string }) => o.id),
    );
  });

  it('rejects an unknown id (409), an empty description (400) and a task objective of another exam (400)', async () => {
    const { client: teacher } = await signupTeacher();
    const examId = await emptyExam(teacher);
    const otherId = await emptyExam(teacher);
    const other = await teacher.put(`/api/exams/${otherId}/objectives`, {
      objectives: [{ unit: '', description: 'ほかの試験のねらい' }],
    });

    expect(
      (await teacher.put(`/api/exams/${examId}/objectives`, {
        objectives: [{ id: other.body.objectives[0].id, unit: '', description: 'x' }],
      })).status,
    ).toBe(409);
    expect(
      (await teacher.put(`/api/exams/${examId}/objectives`, { objectives: [{ unit: '', description: '  ' }] })).status,
    ).toBe(400);

    const task = await teacher.post(`/api/exams/${examId}/tasks`, { order: 0, title: 't', language: 'C' });
    const res = await teacher.patch(`/api/tasks/${task.body.task.id}`, { objectiveId: other.body.objectives[0].id });
    expect(res.status).toBe(400);
  });

  it('only editors of the exam may change them; students never see them', async () => {
    const { client: teacher } = await signupTeacher();
    const examId = await emptyExam(teacher, 'PRACTICE');
    const { client: t2 } = await signup('teacher02');
    expect((await teacher.post('/api/admin/promote-to-teacher', { targetStudentNumber: 'teacher02' })).status).toBe(200);
    const { client: student } = await signup('s001');

    expect((await t2.put(`/api/exams/${examId}/objectives`, { objectives: [] })).status).toBe(403);
    expect((await t2.post(`/api/exams/${examId}/scaffold`, scaffoldBody())).status).toBe(403);
    expect((await student.put(`/api/exams/${examId}/objectives`, { objectives: [] })).status).toBe(403);

    expect((await teacher.post(`/api/exams/${examId}/scaffold`, scaffoldBody())).status).toBe(201);
    await teacher.patch(`/api/exams/${examId}`, { status: 'PUBLISHED' });
    const set = await student.get(`/api/student/practice/exams/${examId}`);
    expect(set.status).toBe(200);
    expect(set.text).not.toContain('if 文で3通り以上に分岐できる');
    const task = await student.get(`/api/student/practice/tasks/${set.body.exam.tasks[0].id}`);
    expect(task.status).toBe(200);
    expect(task.text).not.toContain('if 文で3通り以上に分岐できる');
  });
});

describe('scaffold (ねらいから問題枠を作る)', () => {
  it('appends objectives and placeholder tasks in the exam language after the existing ones', async () => {
    const { client: teacher } = await signupTeacher();
    const { examId } = await createExam(teacher, { publish: false, tasks: [{ title: '既存', language: 'JS' }] });
    await teacher.patch(`/api/exams/${examId}`, { defaultLanguage: 'PYTHON' });
    await teacher.put(`/api/exams/${examId}/objectives`, { objectives: [{ unit: '', description: '既存のねらい' }] });

    const res = await teacher.post(`/api/exams/${examId}/scaffold`, scaffoldBody());
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ objectiveCount: 2, taskCount: 2 });

    const objectives = await all('exam_objectives', { examId }, 'order');
    expect(objectives.map((o) => o.description)).toEqual([
      '既存のねらい',
      'if 文で3通り以上に分岐できる',
      'for 文で合計を求められる',
    ]);
    const tasks = await all('tasks', { examId }, 'order');
    expect(tasks.map((t) => [t.title, t.order, t.language])).toEqual([
      ['既存', 0, 'JS'],
      ['【枠】条件分岐 1', 1, 'PYTHON'],
      ['【枠】条件分岐 2', 2, 'PYTHON'],
    ]);
    expect(tasks[1]!.objectiveId).toBe(objectives[1]!.id);
    expect(tasks[1]!.tags).toEqual(['条件分岐']);
    expect(tasks[1]!.isPublic).toBe(false);
    expect(tasks[2]!.starterCode).toBe('int main(void){}');
    expect(tasks[2]!.points).toBe(20);
  });

  it('rejects an empty or oversized request without creating anything', async () => {
    const { client: teacher } = await signupTeacher();
    const examId = await emptyExam(teacher);
    expect((await teacher.post(`/api/exams/${examId}/scaffold`, { objectives: [] })).status).toBe(400);
    const many = {
      objectives: Array.from({ length: 6 }, (_, i) => ({
        unit: '',
        description: `ねらい${i}`,
        tasks: Array.from({ length: 10 }, (_, j) => ({ title: `枠${i}-${j}` })),
      })),
    };
    expect((await teacher.post(`/api/exams/${examId}/scaffold`, many)).status).toBe(400);
    expect(await all('exam_objectives', { examId })).toHaveLength(0);
    expect(await all('tasks', { examId })).toHaveLength(0);
  });

  it('the publish check reports the placeholder, the missing test cases and an objective no task serves', async () => {
    const { client: teacher } = await signupTeacher();
    const examId = await emptyExam(teacher);
    await teacher.post(`/api/exams/${examId}/scaffold`, scaffoldBody());
    const { body } = await teacher.get(`/api/exams/${examId}/publish-check`);
    const messages: string[] = body.issues.map((i: { message: string }) => i.message);
    expect(messages).toContain(`問題「【枠】条件分岐 1」: 問題文に未記入の箇所（${SCAFFOLD_TODO_MARK}）が残っています。`);
    expect(messages).toContain('問題「【枠】条件分岐 1」: テストケースがありません。');
    expect(messages).toContain('ねらい「for 文で合計を求められる」に対応する問題がありません。');
    expect(messages.some((m) => m.includes('if 文で3通り以上に分岐できる'))).toBe(false);
  });
});

describe('copies keep the objectives', () => {
  async function setup() {
    const { client: teacher } = await signupTeacher();
    const examId = await emptyExam(teacher);
    await teacher.post(`/api/exams/${examId}/scaffold`, scaffoldBody());
    return { teacher, examId };
  }

  async function objectivesOf(examId: string) {
    const objectives = await all('exam_objectives', { examId }, 'order');
    const tasks = await all('tasks', { examId }, 'order');
    return {
      objectives: objectives.map((o) => [o.unit, o.description]),
      taskObjectives: tasks.map((t) => objectives.findIndex((o) => o.id === t.objectiveId)),
    };
  }

  it('exam duplication and export → import carry the list and each task’s objective', async () => {
    const { teacher, examId } = await setup();
    const original = await objectivesOf(examId);
    expect(original.taskObjectives).toEqual([0, 0]);

    const dup = await teacher.post(`/api/exams/${examId}/duplicate`, {});
    expect(dup.status).toBe(201);
    expect(await objectivesOf(dup.body.exam.id)).toEqual(original);

    const exported = await teacher.get(`/api/exams/${examId}/export`);
    const file = JSON.parse(exported.text);
    expect(file.exams[0].objectives).toHaveLength(2);
    expect(file.exams[0].tasks.map((t: { objectiveIndex: number | null }) => t.objectiveIndex)).toEqual([0, 0]);
    const imported = await importFile(teacher, file);
    expect(imported.status).toBe(201);
    expect(await objectivesOf(imported.body.exams[0].id)).toEqual(original);
  });

  it('an import with an out-of-range objectiveIndex is rejected; a file without objectives still imports', async () => {
    const { teacher, examId } = await setup();
    const file = JSON.parse((await teacher.get(`/api/exams/${examId}/export`)).text);
    expect((await importFile(teacher, { ...file, exams: [{ ...file.exams[0], objectives: [] }] })).status).toBe(400);
    const legacy = {
      format: 'wasm-exam/v1',
      exam: file.exams[0].exam,
      tasks: file.exams[0].tasks.map((t: Record<string, unknown>) => ({ ...t, objectiveIndex: undefined })),
    };
    const res = await importFile(teacher, legacy);
    expect(res.status).toBe(201);
    expect(await all('exam_objectives', { examId: res.body.exams[0].id })).toHaveLength(0);
  });

  it('a task copied within the exam keeps its objective, into another exam loses it', async () => {
    const { teacher, examId } = await setup();
    const otherId = await emptyExam(teacher);
    const [task] = await all('tasks', { examId }, 'order');
    const same = await teacher.post(`/api/tasks/${task!.id}/duplicate`, {});
    expect(same.body.task.objectiveId).toBe(task!.objectiveId);
    const other = await teacher.post(`/api/tasks/${task!.id}/duplicate`, { examId: otherId });
    expect(other.body.task.objectiveId).toBe(null);
  });

  it('the sample sets come with one objective per task', async () => {
    const { client: teacher } = await signupTeacher();
    const res = await teacher.post('/api/exams/samples', { mode: 'EXAM', language: 'C' });
    const { objectives, taskObjectives } = await objectivesOf(res.body.exam.id);
    expect(objectives).toHaveLength(8);
    expect(taskObjectives).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});
