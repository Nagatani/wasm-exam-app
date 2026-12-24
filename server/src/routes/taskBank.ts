import { sql } from '../lib/db.ts';
import type { Task } from '../lib/dbTypes.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { parseLanguageParam } from '../lib/language.ts';
import { createRouter } from '../lib/http.ts';
import { groupBy } from '../lib/taskQueries.ts';

// A searchable view across every task the caller is allowed to discover:
// those of the exams they created or co-edit, plus anything another
// teacher has marked `isPublic`. This is a *discovery* boundary only — it
// doesn't restrict direct task/exam access, which stays the existing
// "any teacher can edit any exam" admin-console model (see CLAUDE.md). No
// separate bank/template model: every task ever authored is itself a bank
// entry, reusing the existing duplicate-into-exam endpoint to "add" one.
export const taskBankRouter = createRouter();

taskBankRouter.use(requireAuth, requireRole('TEACHER'));

function parseTags(raw: unknown): string[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

function makeStatementPreview(markdown: string): string {
  const normalized = markdown.replace(/\s+/g, ' ').trim();
  if (normalized.length <= 160) return normalized;
  return `${normalized.slice(0, 160)}…`;
}

// How this exact task has been used so far — aggregate counts only (no
// student is identifiable), to help pick a task of the right difficulty:
// exam submissions and how many were AC, practice students who submitted and
// how many of them have solved it.
interface TaskUsageStats {
  examSubmissions: number;
  examAccepted: number;
  practiceStudents: number;
  practiceSolvedStudents: number;
}

// Search results per request; the page says when there are more.
const MAX_RESULTS = 200;

const EMPTY_STATS: TaskUsageStats = {
  examSubmissions: 0,
  examAccepted: 0,
  practiceStudents: 0,
  practiceSolvedStudents: 0,
};

async function usageStats(taskIds: string[]): Promise<Map<string, TaskUsageStats>> {
  const result = new Map<string, TaskUsageStats>();
  if (taskIds.length === 0) return result;
  const get = (id: string) => {
    let s = result.get(id);
    if (!s) {
      s = { ...EMPTY_STATS };
      result.set(id, s);
    }
    return s;
  };
  const [exam, practice] = await Promise.all([
    sql<{ taskId: string; total: number; accepted: number }[]>`
      SELECT "taskId", count(*)::int AS total, (count(*) FILTER (WHERE "overallStatus" = 'AC'))::int AS accepted
      FROM submissions WHERE "taskId" IN ${sql(taskIds)} GROUP BY "taskId"`,
    sql<{ taskId: string; students: number; solved: number }[]>`
      SELECT "taskId", count(DISTINCT "studentId")::int AS students,
        (count(DISTINCT "studentId") FILTER (WHERE "currentStatus" = 'AC'))::int AS solved
      FROM practice_submissions WHERE "taskId" IN ${sql(taskIds)} GROUP BY "taskId"`,
  ]);
  for (const row of exam) {
    const s = get(row.taskId);
    s.examSubmissions = row.total;
    s.examAccepted = row.accepted;
  }
  for (const row of practice) {
    const s = get(row.taskId);
    s.practiceStudents = row.students;
    s.practiceSolvedStudents = row.solved;
  }
  return result;
}

// The exams the caller works on: their own and the ones they co-edit.
const editableBy = (userId: string) => sql`(e."createdById" = ${userId}
  OR EXISTS (SELECT 1 FROM exam_editors x WHERE x."examId" = e.id AND x."userId" = ${userId}))`;

taskBankRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const language = typeof req.query.language === 'string' ? parseLanguageParam(req.query.language) : null;
  const tags = parseTags(req.query.tags);
  const sort =
    req.query.sort === 'title' || req.query.sort === 'points' ? req.query.sort : 'newest';

  const visibility =
    req.query.scope === 'mine'
      ? sql`e."createdById" = ${userId}`
      : req.query.scope === 'editable'
        ? editableBy(userId)
        : req.query.scope === 'public'
          ? sql`t."isPublic"`
          : sql`(${editableBy(userId)} OR t."isPublic")`;
  // A case-insensitive substring: LIKE's wildcards in q are taken literally.
  const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const orderBy =
    sort === 'title'
      ? sql`t.title ASC, t."createdAt" DESC`
      : sort === 'points'
        ? sql`t.points DESC, t."createdAt" DESC`
        : sql`t."createdAt" DESC`;

  // Copies of one task over the years are one entry: the newest that matches,
  // with the older ones as its past versions.
  const matching = sql`
    SELECT t.*, e.title AS "examTitle", e."createdById" AS "examCreatedById", u."displayName" AS "ownerName",
      COALESCE(t."originId", t.id) AS origin,
      row_number() OVER (PARTITION BY COALESCE(t."originId", t.id) ORDER BY t."createdAt" DESC, t.id) AS version
    FROM tasks t JOIN exams e ON e.id = t."examId" JOIN users u ON u.id = e."createdById"
    WHERE ${visibility}
      ${q ? sql`AND (t.title ILIKE ${pattern} OR t."statementMarkdown" ILIKE ${pattern})` : sql``}
      ${language ? sql`AND t.language = ${language}` : sql``}
      ${tags.length > 0 ? (req.query.tagMatch === 'all' ? sql`AND t.tags @> ${tags}::text[]` : sql`AND t.tags && ${tags}::text[]`) : sql``}`;
  type Found = Task & { examTitle: string; examCreatedById: string; ownerName: string; testCaseCount: number; origin: string };
  const found = await sql<Found[]>`
    SELECT t.*, (SELECT count(*)::int FROM test_cases c WHERE c."taskId" = t.id) AS "testCaseCount"
    FROM (${matching}) t WHERE t.version = 1
    ORDER BY ${orderBy}
    LIMIT ${MAX_RESULTS + 1}`;
  const tasks = found.slice(0, MAX_RESULTS);

  const older =
    tasks.length === 0
      ? []
      : await sql<Pick<Found, 'id' | 'title' | 'examTitle' | 'ownerName' | 'createdAt' | 'origin'>[]>`
          SELECT t.id, t.title, t."examTitle", t."ownerName", t."createdAt", t.origin
          FROM (${matching}) t WHERE t.version > 1 AND t.origin IN ${sql(tasks.map((t) => t.origin))}
          ORDER BY t."createdAt" DESC, t.id`;
  const olderOf = groupBy(older, (t) => t.origin);

  const stats = await usageStats([...tasks, ...older].map((t) => t.id));

  res.json({
    // More matched than are listed.
    truncated: found.length > MAX_RESULTS,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      statementPreview: makeStatementPreview(t.statementMarkdown),
      language: t.language,
      points: t.points,
      tags: t.tags,
      isPublic: t.isPublic,
      testCaseCount: t.testCaseCount,
      examId: t.examId,
      examTitle: t.examTitle,
      ownerName: t.ownerName,
      mine: t.examCreatedById === userId,
      createdAt: t.createdAt,
      stats: stats.get(t.id) ?? EMPTY_STATS,
      pastVersions: (olderOf.get(t.origin) ?? []).map(({ origin: _origin, ...v }) => ({
        ...v,
        stats: stats.get(v.id) ?? EMPTY_STATS,
      })),
    })),
  });
});

// Tag-name autocomplete, scoped to the same visibility as the search above —
// no point suggesting a tag from a task the caller can't even see.
taskBankRouter.get('/tags', async (req, res) => {
  const userId = req.user!.id;
  const tasks = await sql<{ tags: string[] }[]>`
    SELECT t.tags FROM tasks t JOIN exams e ON e.id = t."examId"
    WHERE ${editableBy(userId)} OR t."isPublic"`;
  const tagSet = new Set<string>();
  for (const t of tasks) for (const tag of t.tags) tagSet.add(tag);
  res.json({ tags: [...tagSet].sort((a, b) => a.localeCompare(b, 'ja')) });
});
