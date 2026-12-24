import { after, before, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import { sql, startServer, stopServer } from './helpers.ts';
import { listMigrations, migrate, migrationStatus } from '../../src/lib/migrate.ts';
import {
  ATTEMPT_STATUSES,
  CLAIM_STATUSES,
  EXAM_MODES,
  EXAM_STATUSES,
  RESET_REQUEST_STATUSES,
  ROLES,
  type ComparisonMode,
  type Language,
  type SubmissionStatus,
} from '../../src/lib/dbTypes.ts';
import { LANGUAGES } from '../../src/lib/language.ts';
import { JAVA_MEMORY_LIMIT_MB, JAVA_TIME_LIMIT_MS } from '../../../judge/runner/shared/limits.js';

// The schema is the SQL in db/migrations; the application's view of it is
// src/lib/dbTypes.ts. These checks catch the two drifting apart.

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

// Every value of the shared judging unions (shared/judging.d.ts), checked
// against the union at compile time (npm run typecheck:test).
const SUBMISSION_STATUSES = ['AC', 'WA', 'CE', 'TLE', 'MLE'] as const;
const COMPARISON_MODES = ['EXACT', 'TRIM_TRAILING_WS', 'IGNORE_BLANK_LINES', 'FLOAT', 'IGNORE_CASE'] as const;
export type UnionsComplete = [
  Assert<Equal<(typeof SUBMISSION_STATUSES)[number], SubmissionStatus>>,
  Assert<Equal<(typeof COMPARISON_MODES)[number], ComparisonMode>>,
  Assert<Equal<(typeof LANGUAGES)[number], Language>>,
];

before(startServer);
after(stopServer);

describe('database schema', () => {
  it('every migration is applied', async () => {
    const applied = await sql<{ name: string }[]>`SELECT name FROM schema_migrations ORDER BY name`;
    expect(applied.map((r) => r.name)).toEqual(listMigrations().map((m) => m.name));
  });

  it('stops when the database is ahead of the code', async () => {
    const name = '99990101000000_from_a_newer_version';
    await sql`INSERT INTO schema_migrations (name, checksum) VALUES (${name}, 'x')`;
    try {
      expect((await migrationStatus(sql)).unknown).toEqual([name]);
      const refused = await migrate(sql, { log: () => {} }).then(() => '', (err: Error) => err.message);
      expect(refused).toContain(name);
      expect(await migrate(sql, { log: () => {}, allowNewer: true })).toEqual([]);
    } finally {
      await sql`DELETE FROM schema_migrations WHERE name = ${name}`;
    }
    expect((await migrationStatus(sql)).unknown).toEqual([]);
  });

  it('every enum type has exactly the values the application uses', async () => {
    const rows = await sql<{ type: string; label: string }[]>`
      SELECT t.typname AS type, e.enumlabel AS label
      FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      ORDER BY t.typname, e.enumsortorder`;
    const enums: Record<string, string[]> = {};
    for (const r of rows) (enums[r.type] ??= []).push(r.label);
    const sorted = (values: readonly string[]) => [...values].sort();
    expect(Object.fromEntries(Object.entries(enums).map(([k, v]) => [k, sorted(v)]))).toEqual({
      AttemptStatus: sorted(ATTEMPT_STATUSES),
      ClaimStatus: sorted(CLAIM_STATUSES),
      ComparisonMode: sorted(COMPARISON_MODES),
      ExamMode: sorted(EXAM_MODES),
      ExamStatus: sorted(EXAM_STATUSES),
      Language: sorted(LANGUAGES),
      ResetRequestStatus: sorted(RESET_REQUEST_STATUSES),
      Role: sorted(ROLES),
      SubmissionStatus: sorted(SUBMISSION_STATUSES),
    });
  });

  it("Java's per-test limits: the column defaults equal the shared defaults", async () => {
    const rows = await sql<{ column_name: string; column_default: string }[]>`
      SELECT column_name, column_default FROM information_schema.columns
      WHERE table_name = 'test_cases' AND column_name IN ('timeLimitMs', 'memoryLimitMb')`;
    const defaults = Object.fromEntries(rows.map((r) => [r.column_name, Number(r.column_default)]));
    expect(defaults).toEqual({
      timeLimitMs: JAVA_TIME_LIMIT_MS.default,
      memoryLimitMb: JAVA_MEMORY_LIMIT_MB.default,
    });
  });

  it('ids and "updatedAt" are filled in by the database', async () => {
    const [user] = await sql<{ id: string }[]>`
      INSERT INTO users ("studentNumber", "passwordHash", "displayName") VALUES ('schema_t', 'x', 'x') RETURNING id`;
    expect(user!.id).toMatch(/^[0-9a-f-]{36}$/);
    const [exam] = await sql<{ id: string; updatedAt: Date }[]>`
      INSERT INTO exams (title, "createdById") VALUES ('t', ${user!.id}) RETURNING id, "updatedAt"`;
    await new Promise((r) => setTimeout(r, 5));
    const [changed] = await sql<{ updatedAt: Date }[]>`
      UPDATE exams SET title = 'u' WHERE id = ${exam!.id} RETURNING "updatedAt"`;
    expect(changed!.updatedAt.getTime()).toBeGreaterThan(exam!.updatedAt.getTime());
    await sql`DELETE FROM exams WHERE id = ${exam!.id}`;
    await sql`DELETE FROM users WHERE id = ${user!.id}`;
  });
});
