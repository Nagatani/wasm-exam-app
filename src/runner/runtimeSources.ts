import { PYODIDE_VERSION } from '../../judge/runner/shared/limits.js';
import { CLANG_WEBC_SHA256, MONACO_VERSION, RUNTIME_PATHS } from './runtimeVersions.js';

// Where the browser downloads its run-time-loaded runtimes from.
//
// Default: public CDNs (jsDelivr for Pyodide and Monaco, the Wasmer registry's
// CDN for clang's pinned .webc). With VITE_RUNTIMES_BASE_URL (e.g. `/runtimes`, which the
// consolidated server serves from RUNTIMES_DIR — fill it with
// scripts/fetch-runtimes.mjs) all three come from that one place instead, so a
// classroom downloads them over the campus network and an exam doesn't depend
// on an outside CDN. The layout under the base mirrors what the fetch script
// writes (both use RUNTIME_PATHS from runtimeVersions.js).
//
// VITE_PYODIDE_BASE_URL (older, Pyodide only) still wins for Pyodide.

export const DEFAULT_PYODIDE_BASE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
export const DEFAULT_MONACO_VS_URL = `https://cdn.jsdelivr.net/npm/monaco-editor@${MONACO_VERSION}/min/vs`;
// Where the Wasmer registry itself serves clang/clang@CLANG_VERSION's package.
export const DEFAULT_CLANG_WEBC_URL = `https://registry.wasmer.io/webcimages/${CLANG_WEBC_SHA256}.webc`;

export interface RuntimeSources {
  pyodideBaseUrl: string;
  monacoVsUrl: string;
  clangWebcUrl: string;
}

function withSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

export function resolveRuntimeSources(env: {
  runtimesBaseUrl?: string;
  pyodideBaseUrl?: string;
}): RuntimeSources {
  const base = (env.runtimesBaseUrl ?? '').trim();
  const pyodide = (env.pyodideBaseUrl ?? '').trim();
  const root = base ? withSlash(base) : '';
  return {
    pyodideBaseUrl: pyodide
      ? withSlash(pyodide)
      : root
        ? `${root}${RUNTIME_PATHS.pyodide}`
        : DEFAULT_PYODIDE_BASE_URL,
    monacoVsUrl: root ? `${root}${RUNTIME_PATHS.monacoVs}` : DEFAULT_MONACO_VS_URL,
    clangWebcUrl: root ? `${root}${RUNTIME_PATHS.clangWebc}` : DEFAULT_CLANG_WEBC_URL,
  };
}

export const RUNTIME_SOURCES = resolveRuntimeSources({
  runtimesBaseUrl: import.meta.env ? import.meta.env.VITE_RUNTIMES_BASE_URL : undefined,
  pyodideBaseUrl: import.meta.env ? import.meta.env.VITE_PYODIDE_BASE_URL : undefined,
});
