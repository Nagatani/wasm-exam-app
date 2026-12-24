import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  all,
  createExam,
  draftBody,
  one,
  resetDb,
  signup,
  signupTeacher,
  sql,
  startServer,
  stopServer,
  submitAndGrade,
} from './helpers.ts';
import { ACTIVITY_EVENTS_KEPT } from '../../src/lib/activityLog.ts';

// 操作の記録 (lib/activityLog.ts): copies, pastes and absences reported by the
// task pages, shown to the teacher on the results and the practice stats.

before(startServer);
after(stopServer);
beforeEach(resetDb);

const BATCH = {
  events: [
    { type: 'COPY', ago: 5000, chars: 10 },
    { type: 'PASTE_EXTERNAL', ago: 4000, chars: 120 },
    { type: 'LEAVE', ago: 3000, seconds: 45 },
    { type: 'PAGE_COPY', ago: 2000, chars: 30 },
  ],
};

describe('activity log: exams', () => {
  it('records an attempt per task and shows it on the results, the detail and the CSV', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    const { examId, tasks } = await createExam(teacher, { tasks: [{}, {}] });
    await student.post(`/api/student/exams/${examId}/attempts`);

    const taskId = tasks[0]!.id;
    expect((await student.post(`/api/student/tasks/${taskId}/activity`, BATCH)).status).toBe(200);
    expect(
      (
        await student.post(`/api/student/tasks/${taskId}/activity`, {
          events: [{ type: 'PASTE_EXTERNAL', ago: 0, chars: 5 }],
        })
      ).status,
    ).toBe(200);
    // An empty report changes nothing.
    expect((await student.post(`/api/student/tasks/${tasks[1]!.id}/activity`, { events: [] })).status).toBe(200);

    const row = await one('activity_logs', { taskId, studentId: userId });
    expect(row.attemptId).toBeTruthy();
    expect(row.copyCount).toBe(1);
    expect(row.externalPasteCount).toBe(2);
    expect(row.externalPastedChars).toBe(125);
    expect(row.leaveCount).toBe(1);
    expect(row.leaveSeconds).toBe(45);
    expect(row.pageCopyCount).toBe(1);
    expect(row.events.map((e: { type: string }) => e.type)).toEqual([
      'COPY',
      'PASTE_EXTERNAL',
      'LEAVE',
      'PAGE_COPY',
      'PASTE_EXTERNAL',
    ]);
    expect((await all('activity_logs', {})).length).toBe(1);

    await student.put(`/api/student/tasks/${taskId}/draft`, draftBody('print(3)'));
    await submitAndGrade(student, examId);

    const results = await teacher.get(`/api/exams/${examId}/results`);
    const studentRow = results.body.students.find((s: { id: string }) => s.id === userId);
    expect(studentRow.activity.externalPasteCount).toBe(2);
    expect(studentRow.activity.leaveSeconds).toBe(45);

    const detail = await teacher.get(`/api/exams/${examId}/students/${userId}/submission-detail`);
    expect(detail.body.activity.length).toBe(1);
    expect(detail.body.activity[0].taskId).toBe(taskId);
    expect(detail.body.activity[0].events.length).toBe(5);

    const csv = (await teacher.get(`/api/exams/${examId}/results/csv`)).text;
    // 提出日時 in local time (DISPLAY_TIME_ZONE), not as an ISO / UTC string.
    expect(/,\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},/.test(csv)).toBe(true);
    expect(csv).toContain('外部からの貼り付け回数');
    expect(csv).toContain('画面を離れた時間（秒）');
    // copies, page copies, internal pastes, external pastes, their chars, leaves, seconds
    // … runs, failed runs, pastes after coming back.
    expect(csv).toContain(',1,1,0,2,125,1,45,0,0,0,');

    // A report sent just after the submit (the page being left) still counts …
    expect(
      (await student.post(`/api/student/tasks/${taskId}/activity`, { events: [{ type: 'CUT', ago: 0 }] })).status,
    ).toBe(200);
    // … but not long after.
    await sql`UPDATE exam_attempts SET "submittedAt" = now() - interval '10 minutes' WHERE "studentId" = ${userId}`;
    expect(
      (await student.post(`/api/student/tasks/${taskId}/activity`, { events: [{ type: 'CUT', ago: 0 }] })).status,
    ).toBe(409);

    // 差し戻し removes the attempt and its record.
    expect((await teacher.delete(`/api/exams/${examId}/students/${userId}/results`)).status).toBe(204);
    expect((await all('activity_logs', {})).length).toBe(0);
  });

  it('refuses a report without an attempt, a bad body, and a practice task', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { tasks } = await createExam(teacher);
    const practice = await createExam(teacher, { mode: 'PRACTICE' });

    expect((await student.post(`/api/student/tasks/${tasks[0]!.id}/activity`, BATCH)).status).toBe(409);
    expect(
      (await student.post(`/api/student/tasks/${tasks[0]!.id}/activity`, { events: [{ type: 'X', ago: 0 }] })).status,
    ).toBe(400);
    expect((await student.post(`/api/student/tasks/${practice.tasks[0]!.id}/activity`, BATCH)).status).toBe(404);
    expect((await student.post(`/api/student/practice/tasks/${tasks[0]!.id}/activity`, BATCH)).status).toBe(404);
  });

  it(`keeps the latest ${ACTIVITY_EVENTS_KEPT} events and counts every one`, async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    const { examId, tasks } = await createExam(teacher);
    await student.post(`/api/student/exams/${examId}/attempts`);
    const batches = Math.ceil(ACTIVITY_EVENTS_KEPT / 100) + 1;
    for (let b = 0; b < batches; b++) {
      const events = Array.from({ length: 100 }, (_, i) => ({ type: 'COPY', ago: (100 - i) * 10 }));
      expect((await student.post(`/api/student/tasks/${tasks[0]!.id}/activity`, { events })).status).toBe(200);
    }
    const row = await one('activity_logs', { studentId: userId });
    expect(row.copyCount).toBe(batches * 100);
    expect(row.events.length).toBe(ACTIVITY_EVENTS_KEPT);
    expect(row.droppedEvents).toBe(batches * 100 - ACTIVITY_EVENTS_KEPT);
  });
});

describe('activity log: practice', () => {
  it('records per student × task and shows it on the practice stats', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    const { examId, tasks } = await createExam(teacher, { mode: 'PRACTICE' });
    const taskId = tasks[0]!.id;

    expect((await student.post(`/api/student/practice/tasks/${taskId}/activity`, BATCH)).status).toBe(200);
    expect((await student.post(`/api/student/practice/tasks/${taskId}/activity`, BATCH)).status).toBe(200);
    const rows = await all('activity_logs', { studentId: userId });
    expect(rows.length).toBe(1);
    expect(rows[0]!.attemptId).toBe(null);
    expect(rows[0]!.leaveCount).toBe(2);

    const stats = await teacher.get(`/api/exams/${examId}/practice-stats`);
    const row = stats.body.students.find((s: { id: string }) => s.id === userId);
    expect(row.activity.externalPasteCount).toBe(2);

    const history = await teacher.get(`/api/exams/${examId}/practice-stats/students/${userId}/tasks/${taskId}`);
    expect(history.body.activity.events.length).toBe(8);
    expect(history.body.activity.pageCopyCount).toBe(2);
  });
});
