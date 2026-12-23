// Whether the installed packages are the lock file's: after pulling a change
// that updates dependencies, a forgotten `npm ci` keeps the old versions.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** The direct dependencies of the project in `dir` whose installed version isn't the lock file's. */
export function outdatedPackages(dir) {
  const { packages } = readJson(path.join(dir, 'package-lock.json'));
  const { dependencies = {}, devDependencies = {} } = packages[''];
  return Object.keys({ ...dependencies, ...devDependencies }).flatMap((name) => {
    const locked = packages[`node_modules/${name}`]?.version;
    let installed = null;
    try {
      installed = readJson(path.join(dir, 'node_modules', name, 'package.json')).version;
    } catch {
      /* not installed */
    }
    return installed === locked ? [] : [{ name, locked, installed }];
  });
}
