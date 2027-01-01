// Pinned versions of the browser-side runtimes that are downloaded at run time
// (not bundled by Vite). Plain ESM so scripts/fetch-runtimes.mjs can import it
// too: the self-hosted copy it downloads must be exactly what the app expects.
// (Pyodide's version lives in judge/runner/shared/limits.js, shared with the judge.)
import { PYODIDE_VERSION } from '../../judge/runner/shared/limits.js';

// Monaco editor, loaded through its AMD loader (src/runner/monacoLoader.ts).
export const MONACO_VERSION = '0.58.0';

// C toolchain: the Wasmer registry package clang/clang (clang 16, like the
// judge's clang-16), pinned so the browser always compiles with the same clang.
// The browser loads that version's .webc directly — from the registry's CDN
// (https://registry.wasmer.io/webcimages/<sha256>.webc) or a self-hosted copy — and
// checks it against this SHA-256 before use. To upgrade, look up the new
// version's webcV3 { webcUrl webcSha256 } in the registry's GraphQL API
// (https://registry.wasmer.io/graphql, getPackage(name: "clang/clang")) and
// keep the judge's clang major version in step.
export const CLANG_PACKAGE = 'clang/clang';
export const CLANG_VERSION = '0.160000.1';
export const CLANG_WEBC_SHA256 = 'c127b7bfc0041d02c94045f40be7fb4b3eeb98cede25fad96261b7b90a82f405';

// Layout of a self-hosted runtimes directory (VITE_RUNTIMES_BASE_URL on the
// browser side, RUNTIMES_DIR on the server), relative to its root. The fetch
// script writes exactly these paths and runtimeSources.ts reads them.
export const RUNTIME_PATHS = {
  pyodide: `pyodide/${PYODIDE_VERSION}/`,
  monacoVs: `monaco-editor/${MONACO_VERSION}/min/vs`,
  clangWebc: `clang/${CLANG_WEBC_SHA256}.webc`,
};
