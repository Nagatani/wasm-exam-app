// Admin CLI: list the statement images nothing refers to any more
// (lib/unusedUploads.ts), and delete them with --delete.
//
//   npm --prefix server run unused-uploads -- [--days=30] [--delete]
// In the server container (topology B):
//   docker compose -f docker-compose.prod.yml exec server \
//     node server/dist/cli/unusedUploads.js [--days=30] [--delete]
import '../lib/loadEnv.ts';
import { parseArgs } from 'node:util';
import { sql } from '../lib/db.ts';
import { deleteUploads, unusedUploads } from '../lib/unusedUploads.ts';

async function main() {
  const { values } = parseArgs({
    options: { days: { type: 'string', default: '30' }, delete: { type: 'boolean', default: false } },
  });
  const days = Number(values.days);
  if (!Number.isInteger(days) || days < 1) throw new Error('--days は1以上の整数で指定してください。');

  const { total, unused } = await unusedUploads(days);
  for (const f of unused) console.log(`${f.name}  ${Math.ceil(f.bytes / 1024)}KB  ${f.modifiedAt.toISOString().slice(0, 10)}`);
  const size = (unused.reduce((sum, f) => sum + f.bytes, 0) / 1024 / 1024).toFixed(1);
  console.log(`画像 ${total}件のうち、どこからも使われていない ${days}日以上前のもの: ${unused.length}件（${size}MB）`);
  if (unused.length === 0) return;
  if (values.delete) {
    await deleteUploads(unused);
    console.log('削除しました。');
  } else {
    console.log('削除するには、バックアップを取ってから --delete を付けて実行してください。');
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => sql.end({ timeout: 5 }));
