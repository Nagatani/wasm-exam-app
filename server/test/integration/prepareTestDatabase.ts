import { createSql } from '../../src/lib/db.ts';
import { migrate, migrationStatus } from '../../src/lib/migrate.ts';

// Makes sure a dedicated test database exists and is migrated to the current
// schema. Never touches any database whose name doesn't end in `_test`, so a
// misconfigured URL can't wipe the dev (or a real) database. Shared by the
// `integration` and `judge` suites' global setups — each project has
// its own database so the two can run in parallel without truncating each
// other's rows.
export async function prepareTestDatabase(url: string | undefined): Promise<void> {
  if (!url) throw new Error('Test database URL is not set (see server/test/run.ts).');
  const dbName = testDatabaseName(url);

  // Connect to the server's maintenance database to create the test DB.
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const admin = createSql(adminUrl.toString(), { max: 1 });
  try {
    const [row] = await admin<{ exists: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${dbName}) AS "exists"`;
    if (!row?.exists) await admin`CREATE DATABASE ${admin(dbName)}`;
  } catch (err) {
    throw new Error(
      `Could not reach PostgreSQL for the integration tests (${new URL(url).host}). ` +
        'Start it with `docker compose up -d db` from the repo root, or set TEST_DATABASE_URL.\n' +
        String(err),
    );
  } finally {
    await admin.end();
  }

  const db = createSql(url, { max: 1 });
  try {
    // Left by a branch with other migrations: start over.
    const { unknown, changed } = await migrationStatus(db);
    if (unknown.length || changed.length) {
      testDatabaseName(url);
      await db.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    }
    await migrate(db, { log: () => {} });
  } finally {
    await db.end();
  }
}

function testDatabaseName(url: string): string {
  const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!/^[A-Za-z0-9_]+_test$/.test(dbName)) {
    throw new Error(`Refusing to run tests against "${dbName}": the database name must end in "_test".`);
  }
  return dbName;
}

// Empties every application table of a *_test database (keeps the migration
// history).
export async function truncateAppTables(db: ReturnType<typeof createSql>, url = process.env.DATABASE_URL ?? ''): Promise<void> {
  testDatabaseName(url);
  const tables = await db<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> 'schema_migrations'`;
  if (tables.length === 0) return;
  // DELETE, not TRUNCATE: on these near-empty tables it takes under 1 ms
  // instead of ~40 (no new files to sync). Foreign keys and triggers are off
  // for it, so the order doesn't matter; there are no sequences to restart.
  await db.begin(async (tx) => {
    await tx`SET LOCAL session_replication_role = replica`;
    for (const { tablename } of tables) await tx`DELETE FROM ${tx(tablename)}`;
  });
}
