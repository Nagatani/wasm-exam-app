// Admin CLI: thin out data older than a date (lib/pruneData.ts). Only counts
// unless --apply is given.
//
//   npm --prefix server run prune-data -- --before=2026-04-01 [--apply]
// In the server container (topology B):
//   docker compose -f docker-compose.prod.yml exec server \
//     node server/dist/cli/pruneData.js --before=2026-04-01 [--apply]
import '../lib/loadEnv.ts';
import { parseArgs } from 'node:util';
import { sql } from '../lib/db.ts';
import { pruneOldData, tableSizes } from '../lib/pruneData.ts';

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)}MB`;

async function main() {
  const { values } = parseArgs({ options: { before: { type: 'string' }, apply: { type: 'boolean', default: false } } });
  const before = /^\d{4}-\d{2}-\d{2}$/.test(values.before ?? '') ? new Date(`${values.before}T00:00:00`) : null;
  if (!before || Number.isNaN(before.getTime())) {
    throw new Error('この日より前のデータを対象にする日付を --before=YYYY-MM-DD で指定してください。');
  }
  if (before.getTime() > Date.now()) throw new Error('--before に未来の日付は指定できません。');

  console.log('表の大きさ（大きい順）:');
  for (const { table, bytes } of (await tableSizes()).slice(0, 8)) console.log(`  ${table}: ${megabytes(bytes)}`);
  console.log(`\n${values.before} より前のデータ${values.apply ? 'を整理しました' : '（まだ何も変えていません）'}:`);
  for (const { label, rows } of await pruneOldData(before, values.apply)) console.log(`  ${rows}件  ${label}`);
  console.log(
    values.apply
      ? '\n空いた領域は、以後のデータに再利用されます。'
      : '\n元に戻せない操作です。バックアップを取ってから、--apply を付けて実行してください。',
  );
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => sql.end({ timeout: 5 }));
