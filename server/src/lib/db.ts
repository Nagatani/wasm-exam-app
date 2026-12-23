// The database: PostgreSQL through `postgres` (Postgres.js, no dependencies).
// Queries are plain SQL in tagged templates — values are always sent as
// parameters, never spliced into the text:
//
//   const [exam] = await sql<Exam[]>`SELECT * FROM exams WHERE id = ${id}`;
//
// Tables and columns keep the names the schema was created with (camelCase
// columns, so they are quoted: "examId"). The schema itself is the SQL in
// db/migrations (lib/migrate.ts applies it); row types are in dbTypes.ts.
//
// - Several statements that must succeed together: `sql.begin(async (tx) =>
//   …)`; write a helper as `(db: Db, …)` so it runs on the pool or in a
//   transaction alike.
// - `sql(object, …columns)` builds an insert's column list / an update's SET;
//   `sql(array)` a `WHERE x IN …` list (never empty: guard with a length check).
// - count(*) is an int8, which comes back as a string: write count(*)::int.
// - Ids and "updatedAt" are set by the database (gen_random_uuid(), a trigger).
import postgres, { type ISql } from 'postgres';
import { config } from '../config.ts';

export type Db = ISql;

export function createSql(url: string, options: { max?: number; timeoutSeconds?: number } = {}) {
  const timeout = options.timeoutSeconds ?? 0;
  return postgres(url, {
    max: options.max ?? config.databasePoolSize(),
    // "timestamp" columns hold UTC: the database's CURRENT_TIMESTAMP must be
    // UTC too (Postgres.js reads and writes them as UTC already).
    connection: { TimeZone: 'UTC', ...(timeout > 0 && { statement_timeout: timeout * 1000 }) },
    // The database cancels a slow statement itself; the client-side limits are
    // for one that answers nothing at all (a dead network, a frozen host), and
    // for a pool whose every connection is stuck.
    ...(timeout > 0 && { query_timeout: timeout + 5, queue_timeout: timeout, connect_timeout: 10 }),
    // NOTICEs (e.g. from migrations) aren't errors.
    onnotice: () => {},
  });
}

const DATABASE_URL = process.env.DATABASE_URL;

// The connection pool. Connections open on the first query, so importing
// this without a database (unit tests) is harmless.
export const sql = createSql(DATABASE_URL ?? 'postgresql://localhost/unset', {
  timeoutSeconds: config.databaseTimeoutSeconds(),
});

// A unique constraint refused the row: a concurrent request created the same
// row between our check and our insert.
export function isUniqueViolation(err: unknown): boolean {
  return err instanceof postgres.PostgresError && err.code === '23505';
}

// An object without its undefined properties: for an update, a property left
// undefined means "don't change it".
export function defined<T extends Record<string, unknown>>(values: T): Partial<T> {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as Partial<T>;
}

// null and '' are the same to a form; a Date is compared as sent (ISO).
function sameValue(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) =>
    v === null || v === undefined ? '' : typeof v === 'string' ? v.replace(/\r\n?/g, '\n') : v;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/**
 * Of the columns being changed, those that no longer hold what the editor saw
 * when it was opened (`expected`, as sent by the client; a column it doesn't
 * mention isn't checked). One that already holds the new value is no conflict.
 */
export function conflictingColumns(
  row: Record<string, unknown>,
  values: Record<string, unknown>,
  expected: unknown,
): string[] {
  if (typeof expected !== 'object' || expected === null) return [];
  const seen = expected as Record<string, unknown>;
  return Object.keys(defined(values)).filter(
    (c) => Object.hasOwn(seen, c) && !sameValue(row[c], seen[c]) && !sameValue(row[c], values[c]),
  );
}

// Updates the row `id` of `table` with the defined properties of `values`
// and returns it (undefined if there is no such row). Nothing to change → the
// row as it is.
export async function updateById<T>(
  db: Db,
  table: string,
  id: string,
  values: Record<string, unknown>,
): Promise<T | undefined> {
  const set = defined(values);
  const columns = Object.keys(set);
  const rows =
    columns.length === 0
      ? await db`SELECT * FROM ${db(table)} WHERE id = ${id}`
      : await db`UPDATE ${db(table)} SET ${db(set, columns)} WHERE id = ${id} RETURNING *`;
  return rows[0] as T | undefined;
}
