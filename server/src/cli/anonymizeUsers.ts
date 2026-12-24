// Admin CLI: erase the number and name of disabled accounts, keeping their
// grades and submissions (lib/anonymize.ts). Only lists them unless --apply.
//
//   npm --prefix server run anonymize-users -- <学籍番号>... [--file=<path>, or - for stdin] [--apply]
// In the server container (topology B):
//   docker compose -f docker-compose.prod.yml exec server \
//     node server/dist/cli/anonymizeUsers.js <学籍番号>... [--apply]
import '../lib/loadEnv.ts';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { anonymizeTargets, anonymizeUser, remainingMentions } from '../lib/anonymize.ts';
import { sql } from '../lib/db.ts';

// Code and comments stay as they are; whoever must remove a name there too
// needs to know where to look.
async function reportMentions(targets: Parameters<typeof remainingMentions>[0]) {
  const found = await remainingMentions(targets);
  console.log(
    found.length === 0
      ? '\nコードやコメントの本文に、対象の学籍番号・氏名は見つかりませんでした。'
      : '\n本文に対象の学籍番号・氏名を含む行（自動では変えません。短い氏名は、別の語と一致していることもあります）:',
  );
  for (const { column, rows } of found) console.log(`  ${rows}件  ${column}`);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { file: { type: 'string' }, apply: { type: 'boolean', default: false } },
  });
  // One number per line; further columns are ignored.
  const listed = values.file
    ? readFileSync(values.file === '-' ? 0 : values.file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.split(/[,\t]/)[0].trim())
    : [];
  const numbers = [...positionals, ...listed].filter((n) => n !== '');
  if (numbers.length === 0) throw new Error('対象の学籍番号を指定してください（--file=<1行に1件の一覧> も使えます）。');

  const targets = await anonymizeTargets(numbers);
  if (!values.apply) {
    console.log(`氏名と学籍番号を消去する対象（まだ何も変えていません）: ${targets.length}件`);
    for (const t of targets) console.log(`  ${t.studentNumber} ${t.displayName}`);
    await reportMentions(targets);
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
  await reportMentions(targets);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => sql.end({ timeout: 5 }));
