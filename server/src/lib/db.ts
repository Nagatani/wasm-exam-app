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

export type Db = ISql;

// DATABASE_URL may carry Prisma-era query parameters: `schema` becomes the
// search_path and `connection_limit` the pool size; the rest are dropped.
function connection(url: string): { url: string; searchPath?: string; poolSize?: number } {
  const parsed = new URL(url);
  const schema = parsed.searchParams.get('schema') ?? undefined;
  const limit = Number(parsed.searchParams.get('connection_limit'));
  for (const key of ['schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size']) {
    parsed.searchParams.delete(key);
  }
  return { url: parsed.toString(), searchPath: schema, poolSize: Number.isInteger(limit) && limit > 0 ? limit : undefined };
}

export function createSql(url: string, options: { max?: number } = {}) {
  const { url: cleanUrl, searchPath, poolSize } = connection(url);
  return postgres(cleanUrl, {
    max: options.max ?? poolSize ?? 10,
    // "timestamp" columns hold UTC: the database's CURRENT_TIMESTAMP must be
    // UTC too (Postgres.js reads and writes them as UTC already).
    connection: { TimeZone: 'UTC', ...(searchPath ? { search_path: searchPath } : {}) },
    // NOTICEs (e.g. from migrations) aren't errors.
    onnotice: () => {},
  });
}

const DATABASE_URL = process.env.DATABASE_URL;

// The connection pool. Connections open on the first query, so importing
// this without a database (unit tests) is harmless.
export const sql = createSql(DATABASE_URL ?? 'postgresql://localhost/unset');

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
