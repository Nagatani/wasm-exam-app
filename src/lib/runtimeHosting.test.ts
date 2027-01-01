import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveRuntimeSources } from '../runner/runtimeSources.ts';
import { hostingSummary, probeUrl, runtimeRow, type RuntimeId } from './runtimeHosting.ts';

const here = resolveRuntimeSources({ runtimesBaseUrl: '/runtimes' });
const cdn = resolveRuntimeSources({});
const item = (id: RuntimeId, state: 'ok' | 'missing' | 'damaged' = 'ok') => ({ id, version: '1', state, files: 1, bytes: 1 });
const ids: RuntimeId[] = ['monaco', 'pyodide', 'clang'];

describe('runtime hosting', () => {
  it('asks for a file of the source the app uses', () => {
    assert.match(probeUrl('monaco', here), /^\/runtimes\/monaco-editor\/.+\/min\/vs\/loader\.js$/);
    assert.match(probeUrl('pyodide', here), /^\/runtimes\/pyodide\/[\d.]+\/pyodide\.mjs$/);
    assert.match(probeUrl('clang', cdn), /^https:\/\/registry\.wasmer\.io\//);
  });

  it('is complete only with every file there and reachable', () => {
    const summary = (rows: ReturnType<typeof runtimeRow>[]) => hostingSummary(rows, { error: null });
    assert.equal(summary(ids.map((id) => runtimeRow(item(id), here, true))).ok, true);
    const partly = summary([runtimeRow(item('monaco'), here, true), runtimeRow(item('pyodide', 'missing'), here, false), runtimeRow(item('clang', 'damaged'), here, true)]);
    assert.deepEqual([partly.ok, partly.text], [false, 'セルフホストできていないものが2件あります']);
    assert.equal(runtimeRow(item('monaco'), here, false).ok, false);
    assert.equal(hostingSummary([], { error: 'x' }).text, 'x');
  });

  it('names an outside source, even with the files on the server', () => {
    const rows = ids.map((id) => runtimeRow(item(id), cdn, true));
    assert.equal(rows[0]!.text, '外部から取得（cdn.jsdelivr.net）');
    assert.match(hostingSummary(rows, { error: null }).text, /使っていません/);
  });
});
