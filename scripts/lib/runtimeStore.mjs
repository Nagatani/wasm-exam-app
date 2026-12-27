// The directory of self-hosted browser runtimes on disk: what is there, whether
// it is still what was downloaded, and putting a new copy in place. No network
// here (scripts/fetch-runtimes.mjs brings the files), so it is unit-tested.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Every file of a directory (or the one file) with its SHA-256, by relative path. */
async function checksums(target) {
  if (!statSync(target).isDirectory()) return { '': await sha256(target) };
  const files = readdirSync(target, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(target.length + 1).replaceAll('\\', '/'))
    .sort();
  const sums = {};
  for (const file of files) sums[file] = await sha256(join(target, file));
  return sums;
}

export function runtimeStore(outDir) {
  const at = (path) => join(outDir, path.replace(/\/+$/, ''));
  // A dot directory: the server never serves it.
  const recordOf = (path) => join(outDir, '.checksums', `${path.replace(/\/+$/, '').replaceAll('/', '_')}.json`);

  return {
    /** `sums`: the expected checksums when they are pinned, else those recorded at the download. */
    async inspect(path, sums) {
      const target = at(path);
      if (!existsSync(target)) return { state: 'missing', files: 0, bytes: 0 };
      let expected = sums;
      try {
        expected ??= JSON.parse(readFileSync(recordOf(path), 'utf8'));
      } catch {
        // No record: nothing says these files are complete.
      }
      const found = await checksums(target);
      const names = Object.keys(found);
      const same = expected && Object.entries(expected).every(([name, sum]) => found[name] === sum);
      return {
        state: same ? 'ok' : 'damaged',
        files: names.length,
        bytes: names.reduce((sum, name) => sum + statSync(join(target, name)).size, 0),
      };
    },

    /**
     * `fill(staging)` writes the new copy beside the old one, which is replaced
     * only once the new one is complete: a failed download changes nothing.
     */
    async install(path, fill) {
      const target = at(path);
      const staging = `${target}.partial-${process.pid}`;
      mkdirSync(dirname(target), { recursive: true });
      rmSync(staging, { recursive: true, force: true });
      try {
        await fill(staging);
        const sums = await checksums(staging);
        // Removed, not renamed away: a directory that came with a container's
        // image can't be renamed (EXDEV).
        rmSync(target, { recursive: true, force: true });
        renameSync(staging, target);
        mkdirSync(join(outDir, '.checksums'), { recursive: true });
        writeFileSync(recordOf(path), JSON.stringify(sums));
      } finally {
        rmSync(staging, { recursive: true, force: true });
      }
    },
  };
}
