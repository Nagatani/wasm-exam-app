import { EXPORT_PARTS, IMPORT_PARTS, type ExportPart } from '../../../shared/exportParts.js';
import { recordAudit, type Actor } from './auditLog.ts';
import { sql } from './db.ts';
import type { Exam, ExamObjective, Task } from './dbTypes.ts';
import { createExams } from './examCopy.ts';
import { partsIn, withoutParts } from './exportParts.ts';
import { HttpError, notFound } from './http.ts';
import { portableImportError } from './portableErrors.ts';
import { embeddedImages, IMPORT_BODY_LIMIT, storeImages } from './portableImages.ts';
import { z } from './schema.ts';
import { groupBy, taskContent, withChildren } from './taskQueries.ts';
import {
  importedSettingsSchema,
  MAX_EXAMS_PER_FILE,
  parsePortableExams,
  PORTABLE_EXAMS_FORMAT,
  toPortableExam,
  type PortableExam,
  type PortableExamsFile,
} from './taskPortable.ts';

// Exams and practice sets as one JSON file (lib/taskPortable.ts): the export of
// any number of them, and the import, where the teacher first sees what the
// file holds and settles each exam's settings.

const TOO_LARGE = '1つのファイルには大きすぎます。試験・演習をいくつかに分けて書き出してください。';

export const exportSchema = z.object({
  examIds: z
    .array(z.string())
    .min(1, '書き出す試験・演習を選んでください。')
    .max(MAX_EXAMS_PER_FILE, `一度に書き出せるのは${MAX_EXAMS_PER_FILE}件までです。`),
  // What goes in besides the basics; everything without it.
  parts: z.array(z.enum(EXPORT_PARTS)).default([...EXPORT_PARTS]),
});

// Where images are referred to (lib/unusedUploads.ts lists the same columns).
const texts = (e: Pick<PortableExam, 'exam' | 'tasks'>) => [
  e.exam.description ?? '',
  ...e.tasks.flatMap((t) => [t.statementMarkdown, t.explanationMarkdown]),
];

/** The file's name and text; the exams in the order they were made. */
export async function exportExams(
  examIds: readonly string[],
  parts: readonly ExportPart[] = EXPORT_PARTS,
): Promise<{ name: string; json: string }> {
  const left = EXPORT_PARTS.filter((p) => !parts.includes(p));
  const ids = [...new Set(examIds)];
  const rows = await sql<(Exam & { courseName: string | null; courseTerm: string | null })[]>`
    SELECT e.*, c.name AS "courseName", c.term AS "courseTerm"
    FROM exams e LEFT JOIN courses c ON c.id = e."courseId"
    WHERE e.id IN ${sql(ids)} ORDER BY e."createdAt", e.id`;
  if (rows.length !== ids.length) {
    throw notFound(
      ids.length === 1 ? '試験が見つかりません。' : '選んだ試験・演習の一部が見つかりません。ページを開き直してください。',
    );
  }
  const [tasks, objectives] = await Promise.all([
    sql<Task[]>`SELECT * FROM tasks WHERE "examId" IN ${sql(ids)} ORDER BY "order", id`.then((t) => withChildren(sql, t)),
    sql<ExamObjective[]>`
      SELECT * FROM exam_objectives WHERE "examId" IN ${sql(ids)} ORDER BY "order", "createdAt", id`,
  ]);
  const tasksOf = groupBy(tasks, (t) => t.examId);
  const objectivesOf = groupBy(objectives, (o) => o.examId);
  const exams = rows.map((exam) =>
    withoutParts(
      toPortableExam({
        ...exam,
        course: exam.courseName === null ? null : { name: exam.courseName, term: exam.courseTerm },
        objectives: objectivesOf.get(exam.id) ?? [],
        tasks: (tasksOf.get(exam.id) ?? []).map((t) => ({ ...taskContent(t), objectiveId: t.objectiveId })),
      }),
      left,
    ),
  );
  const several = exams.length > 1;
  const file: PortableExamsFile = {
    format: PORTABLE_EXAMS_FORMAT,
    exams,
    // One exam alone can't be split: it goes without the images that don't fit.
    images: await embeddedImages(left.includes('images') ? [] : exams.flatMap(texts), several ? TOO_LARGE : undefined),
  };
  const json = JSON.stringify(file, null, 2);
  // The import sends it back with the settings beside it.
  if (several && Buffer.byteLength(json) > IMPORT_BODY_LIMIT - 1024 * 1024) throw new HttpError(413, TOO_LARGE);
  return { name: several ? `試験・演習（${exams.length}件）` : rows[0]!.title, json };
}

function readFile(raw: unknown): PortableExamsFile {
  const parsed = parsePortableExams(raw);
  if (!parsed.success) {
    throw new HttpError(400, portableImportError(raw, PORTABLE_EXAMS_FORMAT, parsed.error.issues[0]));
  }
  return parsed.data;
}

/** What the file holds, for the page where the import is settled. Stores nothing. */
export function describeFile(raw: unknown) {
  return readFile(raw).exams.map((entry) => {
    const { exam: { course, ...settings }, objectives, tasks } = entry;
    return {
      settings,
      course,
      parts: partsIn(entry),
      objectiveCount: objectives.length,
      totalPoints: tasks.reduce((sum, t) => sum + t.points, 0),
      tasks: tasks.map((t) => ({
        title: t.title,
        language: t.language,
        points: t.points,
        testCaseCount: t.testCases.length,
        isPublic: t.isPublic,
      })),
    };
  });
}

const importSchema = z.object({
  // The exams to take from the file (by position), with their settings.
  exams: z
    .array(z.object({ index: z.number().int().min(0), settings: importedSettingsSchema }))
    .min(1, '取り込む試験・演習を選んでください。')
    .max(MAX_EXAMS_PER_FILE),
  // Keep each task's 問題バンクで公開; else all arrive private.
  publicTasks: z.boolean().default(false),
  // What to take of the tasks besides the basics; everything without it.
  parts: z.array(z.enum(IMPORT_PARTS)).default([...IMPORT_PARTS]),
});

export async function importExams(body: unknown, actor: Actor & { id: string }) {
  const { file: raw, ...rest } = (body ?? {}) as Record<string, unknown>;
  const file = readFile(raw);
  const parsed = importSchema.safeParse(rest);
  if (!parsed.success) {
    const { message = 'invalid_request', path = [] } = parsed.error.issues[0] ?? {};
    const at = (rest.exams as { index?: unknown }[] | null | undefined)?.[path[1] as number]?.index;
    const title = typeof at === 'number' ? file.exams[at]?.exam.title : undefined;
    throw new HttpError(400, title === undefined ? message : `「${title}」：${message}`);
  }
  const { exams: chosen, publicTasks, parts } = parsed.data;
  const left = IMPORT_PARTS.filter((p) => !parts.includes(p));
  if (new Set(chosen.map((c) => c.index)).size !== chosen.length || chosen.some((c) => c.index >= file.exams.length)) {
    throw new HttpError(400, '取り込む試験・演習の指定が正しくありません。');
  }
  const courseIds = [...new Set(chosen.flatMap((c) => c.settings.courseId ?? []))];
  if (courseIds.length > 0) {
    const found = await sql`SELECT id FROM courses WHERE id IN ${sql(courseIds)} AND "archivedAt" IS NULL`;
    if (found.length !== courseIds.length) {
      throw new HttpError(400, '指定したクラスが見つからないか、アーカイブされています。クラスを選び直してください。');
    }
  }

  const list = chosen.map(({ index, settings }) => ({ settings, content: withoutParts(file.exams[index]!, left) }));
  const { rewrite, missing } = await storeImages(
    file.images ?? [],
    // The description may have been changed on the way.
    list.flatMap(({ settings, content }) => texts({ exam: { ...content.exam, ...settings }, tasks: content.tasks })),
  );
  const exams = await createExams(
    list.map(({ settings, content }) => ({
      settings: { ...settings, description: settings.description && rewrite(settings.description) },
      content: {
        objectives: content.objectives,
        tasks: content.tasks.map((t) => ({
          ...t,
          statementMarkdown: rewrite(t.statementMarkdown),
          explanationMarkdown: rewrite(t.explanationMarkdown),
        })),
      },
    })),
    actor.id,
    {
      publicTasks,
      after: async (tx, created) => {
        for (const exam of created) {
          if (exam.status !== 'PUBLISHED') continue;
          await recordAudit(tx, actor, { action: 'EXAM_STATUS', examId: exam.id, detail: '公開した状態で取り込み' });
        }
      },
    },
  );
  return { exams, missingImages: missing };
}
