// Schema migrations: every directory db/migrations/<timestamp>_<name>/
// holds a migration.sql, applied once each, in name order, each in its own
// transaction. Applied ones are recorded in "schema_migrations" with the
// SHA-256 of the file, and a file changed after it was applied stops the run
// (write a new migration instead).
//
// A database migrated by Prisma (before this) is taken over: the migrations
// its "_prisma_migrations" table records as applied are recorded as applied
// here too (Prisma's checksum is the same SHA-256).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ISql, Sql } from 'postgres';

export const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../db/migrations');

// Any constant: serializes concurrent runs (two servers starting at once).
const LOCK_KEY = 815_342_071;

export interface Migration {
  name: string;
  sql: string;
  checksum: string;
}

export function listMigrations(dir = MIGRATIONS_DIR): Migration[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'migration.sql')))
    .map((d) => d.name)
    .sort()
    .map((name) => {
      const text = fs.readFileSync(path.join(dir, name, 'migration.sql'), 'utf8');
      return { name, sql: text, checksum: crypto.createHash('sha256').update(text).digest('hex') };
    });
}

async function adoptPrismaHistory(db: ISql): Promise<void> {
  const [{ exists }] = await db<{ exists: boolean }[]>`
    SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS "exists"`;
  if (!exists) return;
  await db`
    INSERT INTO schema_migrations (name, checksum, "appliedAt")
    SELECT migration_name, checksum, finished_at FROM _prisma_migrations
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
    ON CONFLICT (name) DO NOTHING`;
}

// Applies every pending migration; returns the names applied. Runs on one
// reserved connection holding an advisory lock, so two servers starting at
// once apply each migration once. Each migration commits on its own: a later
// one may use an enum value an earlier one added (not allowed within one
// transaction).
export async function migrate(sql: Sql, dir = MIGRATIONS_DIR, log: (line: string) => void = console.log): Promise<string[]> {
  const migrations = listMigrations(dir);
  const conn = await sql.reserve();
  try {
    await conn`SELECT pg_advisory_lock(${LOCK_KEY})`;
    try {
      await conn`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          name text PRIMARY KEY,
          checksum text NOT NULL,
          "appliedAt" timestamptz NOT NULL DEFAULT now()
        )`;
      const [{ count }] = await conn<{ count: number }[]>`SELECT count(*)::int AS count FROM schema_migrations`;
      if (count === 0) await adoptPrismaHistory(conn);

      const applied = new Map(
        (await conn<{ name: string; checksum: string }[]>`SELECT name, checksum FROM schema_migrations`).map((r) => [
          r.name,
          r.checksum,
        ]),
      );
      for (const m of migrations) {
        const recorded = applied.get(m.name);
        if (recorded !== undefined && recorded !== m.checksum) {
          throw new Error(
            `マイグレーション ${m.name} は適用後に変更されています。適用済みのファイルは変えず、新しいマイグレーションを追加してください。`,
          );
        }
      }
      const done: string[] = [];
      for (const m of migrations) {
        if (applied.has(m.name)) continue;
        log(`applying ${m.name}`);
        await conn.unsafe('BEGIN');
        try {
          await conn.unsafe(m.sql);
          await conn`INSERT INTO schema_migrations (name, checksum) VALUES (${m.name}, ${m.checksum})`;
          await conn.unsafe('COMMIT');
        } catch (err) {
          await conn.unsafe('ROLLBACK').catch(() => {});
          throw new Error(`マイグレーション ${m.name} に失敗しました: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
        }
        done.push(m.name);
      }
      return done;
    } finally {
      await conn`SELECT pg_advisory_unlock(${LOCK_KEY})`.catch(() => {});
    }
  } finally {
    conn.release();
  }
}

// Read-only: the migrations not yet applied, and applied ones whose file has
// changed since (which would stop `migrate`). A database still on Prisma's
// history is read from that.
export async function migrationStatus(sql: Sql, dir = MIGRATIONS_DIR): Promise<{ pending: string[]; changed: string[] }> {
  const [{ ours, prismas }] = await sql<{ ours: boolean; prismas: boolean }[]>`
    SELECT to_regclass('public.schema_migrations') IS NOT NULL AS ours,
           to_regclass('public._prisma_migrations') IS NOT NULL AS prismas`;
  const rows = ours
    ? await sql<{ name: string; checksum: string }[]>`SELECT name, checksum FROM schema_migrations`
    : [];
  const history =
    rows.length === 0 && prismas
      ? await sql<{ name: string; checksum: string }[]>`
          SELECT migration_name AS name, checksum FROM _prisma_migrations
          WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`
      : rows;
  const applied = new Map(history.map((r) => [r.name, r.checksum]));
  const migrations = listMigrations(dir);
  return {
    pending: migrations.filter((m) => !applied.has(m.name)).map((m) => m.name),
    changed: migrations.filter((m) => applied.has(m.name) && applied.get(m.name) !== m.checksum).map((m) => m.name),
  };
}

// The directory name for a new migration: a UTC timestamp and `name`.
export function newMigrationName(name: string, now = new Date()): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!slug) throw new Error('マイグレーションの名前を英数字で指定してください。');
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return `${stamp}_${slug}`;
}
