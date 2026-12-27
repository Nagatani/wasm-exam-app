import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { remainingMentions } from '../../src/lib/anonymize.ts';
import { sql } from '../../src/lib/db.ts';
import { PRUNED_OUTPUT, pruneOldData, tableSizes } from '../../src/lib/pruneData.ts';
import { deleteUploads, unusedUploads } from '../../src/lib/unusedUploads.ts';
import { UPLOADS_DIR } from '../../src/lib/uploads.ts';
import {
  all,
  count,
  createExam,
  draftBody,
  fakeProgram,
  one,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  submitAndGrade,
  update,
  importFile,
} from './helpers.ts';

// A finished year: archiving a course, carrying its exams over, images that
// travel with an export, and thinning out old data.
before(startServer);
after(stopServer);
beforeEach(resetDb);

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('test image')]);
const onDisk = (name: string) => fs.readFile(path.join(UPLOADS_DIR, name)).catch(() => null);

async function courseWith(teacher: Awaited<ReturnType<typeof signupTeacher>>['client'], name: string, numbers: string[]) {
  const { body } = await teacher.post('/api/courses', { name });
  if (numbers.length > 0) await teacher.post(`/api/courses/${body.course.id}/enrollments`, { studentNumbers: numbers });
  return body.course.id as string;
}

describe('archiving a course', () => {
  it('hides it and its exams from students, lists and figures until it is restored', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const courseId = await courseWith(teacher, '2025年度', ['s001']);
    const exam = await createExam(teacher, { title: '期末' });
    const practice = await createExam(teacher, { title: '練習', mode: 'PRACTICE' });
    for (const e of [exam, practice]) await teacher.patch(`/api/exams/${e.examId}`, { courseId });
    await teacher.post('/api/announcements', { title: '連絡', body: '本文', courseId });

    const seen = async () => [
      (await student.get('/api/student/exams')).body.exams.length,
      (await student.get('/api/student/practice/exams')).body.exams.length,
      (await student.get('/api/student/announcements')).body.announcements.length,
      (await teacher.get('/api/exams/dashboard')).body.overview.totalCourses,
      (await teacher.get('/api/exams/dashboard')).body.overview.publishedExams,
    ];
    expect(await seen()).toEqual([1, 1, 1, 1, 1]);

    // Not while someone is answering.
    await student.post(`/api/student/exams/${exam.examId}/attempts`);
    const url = `/api/courses/${courseId}/archived`;
    expect((await teacher.put(url, { archived: true })).status).toBe(409);
    await student.put(`/api/student/tasks/${exam.tasks[0].id}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
    await submitAndGrade(student, exam.examId);

    expect((await student.put(url, { archived: true })).status).toBe(403);
    expect((await teacher.put(url, { archived: true })).status).toBe(204);
    expect(await seen()).toEqual([0, 0, 0, 0, 0]);
    expect((await student.get(`/api/student/exams/${exam.examId}`)).status).toBe(404);
    // The teacher still finds the exam and its grades.
    const listed = (await teacher.get('/api/exams')).body.exams;
    expect(listed.map((e: { courseArchived: boolean }) => e.courseArchived)).toEqual([true, true]);
    expect((await teacher.get(`/api/exams/${exam.examId}/results`)).body.students).toHaveLength(1);
    const { issues } = (await teacher.get(`/api/exams/${exam.examId}/publish-check`)).body;
    expect(issues.some((i: { message: string }) => i.message.includes('アーカイブされている'))).toBe(true);
    // A copy isn't put where nobody would see it.
    expect((await teacher.post(`/api/exams/${exam.examId}/duplicate`)).body.exam.courseId).toBe(null);

    expect((await teacher.put(url, { archived: false })).status).toBe(204);
    expect(await seen()).toEqual([1, 1, 1, 1, 1]);
    expect(await count('audit_logs', { action: 'COURSE_ARCHIVE' })).toBe(2);
    expect((await teacher.put('/api/courses/none/archived', { archived: true })).status).toBe(404);
  });

  it('copies chosen exams into another course as drafts, all or nothing', async () => {
    const { client: teacher } = await signupTeacher();
    const from = await courseWith(teacher, '2025年度', []);
    const to = await courseWith(teacher, '2026年度', []);
    const ids: string[] = [];
    for (const title of ['第1回', '第2回', '第3回']) {
      const { examId } = await createExam(teacher, { title });
      await teacher.patch(`/api/exams/${examId}`, { courseId: from });
      ids.push(examId);
    }
    const other = await createExam(teacher, { title: '別のクラス' });
    const url = `/api/courses/${from}/copy-exams`;
    expect((await teacher.post(url, { targetCourseId: to, examIds: [ids[0], other.examId] })).status).toBe(409);
    expect((await teacher.post(url, { targetCourseId: 'none', examIds: ids })).status).toBe(400);
    expect(await count('exams', { courseId: to })).toBe(0);

    const res = await teacher.post(url, { targetCourseId: to, examIds: [ids[2], ids[0]] });
    expect(res.status).toBe(201);
    expect(res.body.copied).toBe(2);
    const copies = await all('exams', { courseId: to }, 'title');
    expect(copies.map((e) => [e.title, e.status])).toEqual([['第1回', 'DRAFT'], ['第3回', 'DRAFT']]);
    // In their old order, though copied at once; お試し stays, unless it becomes a practice set.
    expect(copies[0]!.createdAt.getTime() < copies[1]!.createdAt.getTime()).toBe(true);
    await update('exams', { id: ids[1]! }, { isTrial: true });
    expect((await teacher.post(url, { targetCourseId: to, examIds: [ids[1]] })).status).toBe(201);
    expect((await one('exams', { courseId: to, title: '第2回' })).isTrial).toBe(true);
    const asPractice = await teacher.post(`/api/exams/${ids[1]}/duplicate`, { as: 'PRACTICE' });
    expect((await one('exams', { id: asPractice.body.exam.id })).isTrial).toBe(false);
    const file = JSON.parse((await teacher.get(`/api/exams/${ids[1]}/export`)).text);
    const imported = await importFile(teacher, file);
    expect((await one('exams', { id: imported.body.exams[0].id })).isTrial).toBe(true);
    const [task] = await all('tasks', { examId: copies[0]!.id });
    expect(await count('test_cases', { taskId: task!.id })).toBe(2);
  });
});

describe('images in exported files', () => {
  it('travel with the exam and the task, and are checked on the way in', async () => {
    const { client: teacher } = await signupTeacher();
    const { url } = (await teacher.upload('/api/uploads', PNG, 'image/png')).body;
    const name = url.split('/').pop()!;
    const exam = await createExam(teacher, { publish: false });
    const outside = `https://example.com${url}`;
    await teacher.patch(`/api/tasks/${exam.tasks[0].id}`, { statementMarkdown: `![a](${url}) ![b](${outside})` });
    await teacher.patch(`/api/exams/${exam.examId}`, { description: `![c](${url})` });

    const examFile = JSON.parse((await teacher.get(`/api/exams/${exam.examId}/export`)).text);
    const taskFile = JSON.parse((await teacher.get(`/api/tasks/${exam.tasks[0].id}/export`)).text);
    expect(examFile.images).toEqual([{ name, data: PNG.toString('base64') }]);
    expect(taskFile.images).toEqual(examFile.images);

    const without = await teacher.post('/api/exams/export', { examIds: [exam.examId], parts: ['solutions'] });
    expect(JSON.parse(without.text).images).toEqual([]);

    // On the same server the stored file is used again.
    const again = await importFile(teacher, examFile);
    expect([again.status, again.body.missingImages]).toEqual([201, 0]);
    expect((await one('exams', { id: again.body.exams[0].id })).description).toBe(`![c](${url})`);

    // On another one it is stored anew, and only our own references change.
    await fs.rm(path.join(UPLOADS_DIR, name));
    const moved = await teacher.post(`/api/exams/${exam.examId}/tasks/import`, taskFile);
    expect([moved.status, moved.body.missingImages]).toEqual([201, 0]);
    const statement: string = moved.body.tasks[0].statementMarkdown;
    const fresh = /^!\[a\]\(\/uploads\/([\w-]+\.png)\)/.exec(statement)![1]!;
    expect(fresh === name).toBe(false);
    expect(statement.endsWith(`![b](${outside})`)).toBe(true);
    expect((await onDisk(fresh))!.equals(PNG)).toBe(true);

    // A file from before images were embedded.
    const { images: _images, ...older } = examFile;
    expect((await importFile(teacher, older)).body.missingImages).toBe(1);

    // Not an image, too large, or a name that isn't one of ours.
    const withImage = (image: { name: string; data: string }) => ({ ...examFile, images: [image] });
    const text = await importFile(teacher, withImage({ name, data: Buffer.from('<svg>').toString('base64') }));
    expect(text.status).toBe(400);
    const large = Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)]).toString('base64');
    const tooLarge = await importFile(teacher, withImage({ name, data: large }));
    expect([tooLarge.status, tooLarge.body.error.includes('大きすぎます')]).toEqual([400, true]);
    const { client: student } = await signup('s001');
    expect((await student.post('/api/exams/import', { file: examFile, exams: [] })).status).toBe(403);
    await deleteUploads([{ name: fresh, bytes: 0, modifiedAt: new Date() }]);
  });

  it('nothing refers to: listed once old enough, and removed', async () => {
    const { client: teacher } = await signupTeacher();
    const upload = async () => (await teacher.upload('/api/uploads', PNG, 'image/png')).body.url.split('/').pop() as string;
    const [inTask, inExam, inNews, unused, recent] = [await upload(), await upload(), await upload(), await upload(), await upload()];
    const lastYear = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
    for (const name of [inTask, inExam, inNews, unused]) await fs.utimes(path.join(UPLOADS_DIR, name), lastYear, lastYear);
    const exam = await createExam(teacher, { publish: false });
    await teacher.patch(`/api/tasks/${exam.tasks[0].id}`, { statementMarkdown: `![](/uploads/${inTask})` });
    await teacher.patch(`/api/exams/${exam.examId}`, { description: `![](/uploads/${inExam})` });
    await teacher.post('/api/announcements', { title: 'x', body: `![](/uploads/${inNews})` });

    // The folder is shared with the other test files: look at our own files.
    const mine = [inTask, inExam, inNews, unused, recent];
    const found = (await unusedUploads(30)).unused.filter((f) => mine.includes(f.name));
    expect(found.map((f) => f.name)).toEqual([unused]);
    await deleteUploads(found);
    expect(await onDisk(unused)).toBe(null);
    expect(await onDisk(inTask) !== null).toBe(true);
    for (const name of mine) await fs.rm(path.join(UPLOADS_DIR, name), { force: true });
  });
});

describe('thinning out old data', () => {
  it('counts first, then removes only what the grades no longer need', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const exam = await createExam(teacher);
    const taskId = exam.tasks[0].id;
    const long = 'x'.repeat(200);
    await student.post(`/api/student/exams/${exam.examId}/attempts`);
    await student.put(`/api/student/tasks/${taskId}/draft`, draftBody(fakeProgram({ out: ['3', '30'] })));
    await student.post(`/api/student/tasks/${taskId}/activity`, { events: [{ type: 'COPY', chars: 5, ago: 0 }] });
    await submitAndGrade(student, exam.examId);
    const results = [
      { testCaseId: 'a', isSample: true, status: 'AC', actualOutput: long },
      { testCaseId: 'b', isSample: false, status: 'WA', actualOutput: long },
    ];
    await sql`UPDATE submissions SET results = ${sql.json(results)}`;
    await teacher.post('/api/announcements', { title: '終わった連絡', body: 'x', expiresAt: '2020-01-01T00:00:00Z' });
    const before = await one('submissions', {});

    const future = new Date(Date.now() + 60_000);
    const longAgo = new Date('2021-01-01T00:00:00Z');
    const counts = async (date: Date, apply: boolean) => (await pruneOldData(date, apply)).map((c) => c.rows);
    // activity, practice submissions, submissions, drafts, requests, announcements
    expect(await counts(longAgo, false)).toEqual([0, 0, 0, 0, 0, 1]);
    expect(await counts(future, false)).toEqual([1, 0, 1, 1, 0, 1]);
    expect(await count('announcements')).toBe(1);
    expect(await count('task_drafts')).toBe(1);

    expect(await counts(future, true)).toEqual([1, 0, 1, 1, 0, 1]);
    expect(await counts(future, true)).toEqual([0, 0, 0, 0, 0, 0]);
    const now = await one('submissions', {});
    expect([now.code, now.score, now.overallStatus]).toEqual([before.code, before.score, before.overallStatus]);
    expect(now.results).toEqual([{ ...results[0], actualOutput: PRUNED_OUTPUT }, results[1]]);
    const log = await one('activity_logs', {});
    expect([log.copyCount, log.droppedEvents, log.events]).toEqual([1, 1, []]);
    expect((await student.get(`/api/student/exams/${exam.examId}/result`)).status).toBe(200);
    expect((await tableSizes()).some((t) => t.table === 'submissions' && t.bytes > 0)).toBe(true);
  });
});

describe('what is left after erasing a person', () => {
  it('counts the rows whose code or comments name them, whatever the case and spacing', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId } = await signup('s001');
    const target = { id: userId, studentNumber: 's001', displayName: '山田 太郎' };
    const exam = await createExam(teacher, { title: '試験' });
    await student.post(`/api/student/exams/${exam.examId}/attempts`);
    const taskId = exam.tasks[0]!.id;
    await student.put(`/api/student/tasks/${taskId}/draft`, draftBody('// S001 山田太郎'));
    expect(await remainingMentions([target])).toEqual([{ column: 'task_drafts.code', rows: 1 }]);
    await submitAndGrade(student, exam.examId);
    expect((await remainingMentions([target])).map((m) => m.column)).toContain('submissions.code');
    expect(await remainingMentions([{ ...target, studentNumber: 'zzz', displayName: '' }])).toEqual([]);
  });
});

describe('an image that cannot be stored', () => {
  it('says why, and leaves no file', async () => {
    const { client: teacher } = await signupTeacher();
    const files = async () => (await fs.readdir(UPLOADS_DIR)).length;
    await fs.mkdir(UPLOADS_DIR, { recursive: true });
    const before = await files();
    await fs.chmod(UPLOADS_DIR, 0o555);
    try {
      const res = await teacher.upload('/api/uploads', PNG, 'image/png');
      expect(res.status).toBe(500);
      expect(res.body.error).toContain('書き込めません');
    } finally {
      await fs.chmod(UPLOADS_DIR, 0o755);
    }
    expect(await files()).toBe(before);
  });
});
