// Database migrations (lib/migrate.ts).
//
//   npm --prefix server run db:migrate          apply pending migrations (DATABASE_URL)
//   npm --prefix server run db:status           list pending ones without applying (exit 1 if any)
//   npm --prefix server run db:new -- <name>    create db/migrations/<timestamp>_<name>/migration.sql
//
// In the server container (topology B) the entrypoint runs the compiled
// dist/cli/migrate.js before the server starts.
import fs from 'node:fs';
import path from 'node:path';
import '../lib/loadEnv.ts';
import { createSql } from '../lib/db.ts';
import { MIGRATIONS_DIR, migrate, migrationStatus, newMigrationName } from '../lib/migrate.ts';

async function main(): Promise<void> {
  const [command = 'up', name] = process.argv.slice(2);
  if (command === 'new') {
    const dir = path.join(MIGRATIONS_DIR, newMigrationName(name ?? ''));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'migration.sql'), '-- What this migration changes, and why.\n');
    console.log(path.relative(process.cwd(), path.join(dir, 'migration.sql')));
    return;
  }
  if (command !== 'up' && command !== 'status') {
    console.error('Usage: migrate [up] | status | new <name>');
    process.exitCode = 2;
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL が設定されていません。');
    process.exitCode = 1;
    return;
  }
  const sql = createSql(url, { max: 1 });
  try {
    if (command === 'status') {
      const { pending, changed, isNew } = await migrationStatus(sql);
      if (isNew) console.log('new database');
      for (const name of changed) console.log(`changed after it was applied: ${name}`);
      for (const name of pending) console.log(`pending: ${name}`);
      console.log(pending.length || changed.length ? '適用されていない、または変更されたマイグレーションがあります。' : 'すべて適用済みです。');
      if (pending.length || changed.length) process.exitCode = 1;
      return;
    }
    const applied = await migrate(sql);
    console.log(applied.length ? `${applied.length} 件のマイグレーションを適用しました。` : '適用済みです（新しいマイグレーションはありません）。');
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
