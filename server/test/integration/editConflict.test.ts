import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { createExam, resetDb, signup, signupTeacher, startServer, stopServer, update } from './helpers.ts';

// A save refused because someone else changed the same field first: the 409
// carries both what is stored now and who stored it (lib/editConflict.ts).

before(startServer);
after(stopServer);
beforeEach(resetDb);

async function twoEditors() {
  const { client: first, userId } = await signupTeacher();
  await update('users', { id: userId }, { displayName: '山田 太郎' });
  const { client: second } = await signup('teacher02');
  await first.post('/api/admin/promote-to-teacher', { targetStudentNumber: 'teacher02' });
  const { examId, tasks } = await createExam(first, { publish: false });
  expect((await first.post(`/api/exams/${examId}/editors`, { studentNumber: 'teacher02' })).status).toBe(201);
  return { first, second, examId, task: tasks[0]! };
}

describe('a conflicting save', () => {
  it('answers with the stored value and who saved it', async () => {
    const { first, second, examId, task } = await twoEditors();
    const cases: [string, string, string, unknown][] = [
      [`/api/exams/${examId}`, 'description', '説明', 'theirs'],
      [`/api/tasks/${task.id}`, 'statementMarkdown', '問題文', 'theirs'],
      [`/api/test-cases/${task.testCaseIds[0]}`, 'input', '入力', 'theirs'],
    ];
    for (const [url, name, label, theirs] of cases) {
      expect((await first.patch(url, { [name]: theirs })).status).toBe(200);
      const refused = await second.patch(url, { [name]: 'mine', expected: { [name]: 'as opened' } });
      expect(refused.status).toBe(409);
      expect(refused.body.error).toContain(label);
      expect(refused.body.conflict).toEqual({ updatedBy: '山田 太郎', fields: [{ name, label, current: theirs }] });
      // Saved on top of what was shown: accepted.
      expect((await second.patch(url, { [name]: 'mine', expected: { [name]: theirs } })).status).toBe(200);
    }
  });

  it('works for the solution, too', async () => {
    const { first, second, task } = await twoEditors();
    const url = `/api/tasks/${task.id}/solutions/C`;
    expect((await first.put(url, { code: 'theirs' })).status).toBe(200);
    const refused = await second.put(url, { code: 'mine', expectedCode: '' });
    expect(refused.status).toBe(409);
    expect(refused.body.conflict).toEqual({
      updatedBy: '山田 太郎',
      fields: [{ name: 'code', label: '解答例', current: 'theirs' }],
    });
  });
});
