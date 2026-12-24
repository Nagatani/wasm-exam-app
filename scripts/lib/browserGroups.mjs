import { readdirSync } from 'node:fs';
import path from 'node:path';
import { root } from './docker.mjs';

// The browser specs in groups that can run at the same time, each with its
// own server and database — for scripts/check.mjs and the CI's matrix:
//   node scripts/lib/browserGroups.mjs 1    the spec files of group 1
// exam-access, exam-flow
// and navigation share data and run in this order; the other spec files are
// dealt out, so a new one is never forgotten.
export function browserGroups() {
  const shared = ['exam-access', 'exam-flow', 'navigation'];
  const others = readdirSync(path.join(root, 'e2e'))
    .filter((f) => f.endsWith('.spec.ts'))
    .map((f) => f.replace('.spec.ts', ''))
    .filter((f) => !shared.includes(f));
  // Three more groups: the long specs apart, the rest dealt out in turn.
  const long = ['server-grading', 'zz-pages', 'zy-lecture-flow'].filter((f) => others.includes(f));
  const rest = others.filter((f) => !long.includes(f));
  const groups = [0, 1, 2].map((n) => [...rest.filter((_, i) => i % 3 === n), ...long.filter((_, i) => i % 3 === n)]);
  return [shared, ...groups].map((group) => group.map((f) => `e2e/${f}.spec.ts`));
}

if (process.argv[1] === import.meta.filename) {
  console.log(browserGroups()[Number(process.argv[2]) - 1].join(' '));
}
