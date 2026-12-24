// Admin CLI: erase the number and name of disabled accounts, keeping their
// grades and submissions (lib/anonymize.ts). Only lists them unless --apply.
//
//   npm --prefix server run anonymize-users -- <学籍番号>... [--file=<path>] [--apply]
// In the server container (topology B):
//   docker compose -f docker-compose.prod.yml exec server \
//     node server/dist/cli/anonymizeUsers.js <学籍番号>... [--apply]
import '../lib/loadEnv.ts';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { anonymizeTargets, anonymizeUser } from '../lib/anonymize.ts';
import { sql } from '../lib/db.ts';

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { file: { type: 'string' }, apply: { type: 'boolean', default: false } },
  });
  // One number per line; further columns are ignored.
  const listed = values.file
    ? readFileSync(values.file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.split(/[,\t]/)[0].trim())
    : [];
  const numbers = [...positionals, ...listed].filter((n) => n !== '');
  if (numbers.length === 0) throw new Error('対象の学籍番号を指定してください（--file=<1行に1件の一覧> も使えます）。');

  const targets = await anonymizeTargets(numbers);
  if (!values.apply) {
    console.log(`氏名と学籍番号を消去する対象（まだ何も変えていません）: ${targets.length}件`);
    for (const t of targets) console.log(`  ${t.studentNumber} ${t.displayName}`);
    console.log('\n元に戻せない操作です。対象を確かめ、バックアップを取ってから、--apply を付けて実行してください。');
    return;
  }
  let done = 0;
  try {
    for (const t of targets) {
      await anonymizeUser(t.id);
      done += 1;
    }
  } finally {
    // Not which became which: that would undo it.
    console.log(`${done} / ${targets.length}件の氏名と学籍番号を消去しました。`);
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => sql.end({ timeout: 5 }));
