import { PYODIDE_VERSION } from '../../judge/runner/shared/limits.js';
import { MONACO_VERSION, RUNTIME_PATHS } from './runtimeVersions.js';

// Where the browser downloads its run-time-loaded runtimes from.
//
// Default: public CDNs (jsDelivr for Pyodide and Monaco, the Wasmer registry
// for clang). With VITE_RUNTIMES_BASE_URL (e.g. `/runtimes`, which the
// consolidated server serves from RUNTIMES_DIR — fill it with
// scripts/fetch-runtimes.mjs) all three come from that one place instead, so a
// classroom downloads them over the campus network and an exam doesn't depend
// on an outside CDN. The layout under the base mirrors what the fetch script
// writes (both use RUNTIME_PATHS from runtimeVersions.js).
//
// VITE_PYODIDE_BASE_URL (older, Pyodide only) still wins for Pyodide.

export const DEFAULT_PYODIDE_BASE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
export const DEFAULT_MONACO_VS_URL = `https://cdn.jsdelivr.net/npm/monaco-editor@${MONACO_VERSION}/min/vs`;

export interface RuntimeSources {
  pyodideBaseUrl: string;
  monacoVsUrl: string;
  // null = load clang from the Wasmer registry.
  clangWebcUrl: string | null;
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
    clangWebcUrl: root ? `${root}${RUNTIME_PATHS.clangWebc}` : null,
  };
}

export const RUNTIME_SOURCES = resolveRuntimeSources({
  runtimesBaseUrl: import.meta.env ? import.meta.env.VITE_RUNTIMES_BASE_URL : undefined,
  pyodideBaseUrl: import.meta.env ? import.meta.env.VITE_PYODIDE_BASE_URL : undefined,
});
