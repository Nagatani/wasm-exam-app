// Database migrations (lib/migrate.ts).
//
//   npm --prefix server run db:migrate          apply pending migrations (DATABASE_URL)
//   npm --prefix server run db:status           list pending, changed or unknown ones without applying (exit 1 if any)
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
      const { pending, changed, unknown, isNew } = await migrationStatus(sql);
      if (isNew) console.log('new database');
      for (const name of changed) console.log(`changed after it was applied: ${name}`);
      for (const name of unknown) console.log(`not in this code: ${name}`);
      for (const name of pending) console.log(`pending: ${name}`);
      if (unknown.length) console.log('データベースが、このコードより新しい状態です。切り戻しなら、更新前のバックアップをリストアしてください。');
      if (pending.length || changed.length) console.log('適用されていない、または変更されたマイグレーションがあります。');
      if (pending.length || changed.length || unknown.length) process.exitCode = 1;
      else console.log('すべて適用済みです。');
      return;
    }
    const applied = await migrate(sql, { allowNewer: process.env.MIGRATE_ALLOW_NEWER === 'true' });
    console.log(applied.length ? `${applied.length} 件のマイグレーションを適用しました。` : '適用済みです（新しいマイグレーションはありません）。');
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
