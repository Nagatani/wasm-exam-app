import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CLANG_WEBC_URL,
  DEFAULT_MONACO_VS_URL,
  DEFAULT_PYODIDE_BASE_URL,
  resolveRuntimeSources,
} from './runtimeSources.ts';
import { CLANG_WEBC_SHA256, MONACO_VERSION } from './runtimeVersions.js';
import { PYODIDE_VERSION } from '../../judge/runner/shared/limits.js';

describe('resolveRuntimeSources', () => {
  it('uses the public CDNs when nothing is configured', () => {
    for (const env of [{}, { runtimesBaseUrl: '  ', pyodideBaseUrl: '' }]) {
      assert.deepEqual(resolveRuntimeSources(env), {
        pyodideBaseUrl: DEFAULT_PYODIDE_BASE_URL,
        monacoVsUrl: DEFAULT_MONACO_VS_URL,
        clangWebcUrl: DEFAULT_CLANG_WEBC_URL,
      });
    }
    assert.equal(DEFAULT_PYODIDE_BASE_URL, `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`);
    assert.equal(DEFAULT_CLANG_WEBC_URL, `https://registry.wasmer.io/webcimages/${CLANG_WEBC_SHA256}.webc`);
    assert.equal(DEFAULT_MONACO_VS_URL, `https://cdn.jsdelivr.net/npm/monaco-editor@${MONACO_VERSION}/min/vs`);
  });

  it('takes every runtime from the self-hosted base, with or without a trailing slash', () => {
    for (const base of ['/runtimes', '/runtimes/']) {
      assert.deepEqual(resolveRuntimeSources({ runtimesBaseUrl: base }), {
        pyodideBaseUrl: `/runtimes/pyodide/${PYODIDE_VERSION}/`,
        monacoVsUrl: `/runtimes/monaco-editor/${MONACO_VERSION}/min/vs`,
        clangWebcUrl: `/runtimes/clang/${CLANG_WEBC_SHA256}.webc`,
      });
    }
  });

  it('lets VITE_PYODIDE_BASE_URL override Pyodide only, always with a trailing slash', () => {
    assert.equal(
      resolveRuntimeSources({ pyodideBaseUrl: '/pyodide/v0.28.0/full' }).pyodideBaseUrl,
      '/pyodide/v0.28.0/full/',
    );
    const both = resolveRuntimeSources({
      runtimesBaseUrl: '/runtimes',
      pyodideBaseUrl: 'https://mirror.example.ac.jp/pyodide/',
    });
    assert.equal(both.pyodideBaseUrl, 'https://mirror.example.ac.jp/pyodide/');
    assert.equal(both.clangWebcUrl, `/runtimes/clang/${CLANG_WEBC_SHA256}.webc`);
  });
});
