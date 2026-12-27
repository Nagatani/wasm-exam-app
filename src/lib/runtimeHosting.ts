import type { RuntimeHosting, RuntimeItem } from '../../shared/apiTypes';
import type { RuntimeSources } from '../runner/runtimeSources';

// 管理者メニュー「実行環境の配信」: what the browser downloads while the app runs,
// and whether it comes from this server.

export type RuntimeId = RuntimeItem['id'];

export const RUNTIME_INFO: Record<RuntimeId, { label: string; use: string }> = {
  monaco: { label: 'Monaco Editor', use: 'コードエディタ' },
  pyodide: { label: 'Pyodide', use: 'Python の実行' },
  clang: { label: 'clang', use: 'C のコンパイル' },
};

/** Part of the build, so always from this server. */
export const BUNDLED: { label: string; use: string }[] = [
  { label: 'Demitasse', use: 'Java の実行' },
  { label: 'Wasmer SDK', use: 'C の実行' },
  { label: 'sucrase', use: 'TypeScript の変換' },
  { label: 'KaTeX', use: '数式の表示' },
  { label: 'WebLLM', use: 'AI機能の本体（モデルは別）' },
];

/** A file of each runtime to ask for, as a student's browser would. */
export function probeUrl(id: RuntimeId, sources: RuntimeSources): string {
  if (id === 'monaco') return `${sources.monacoVsUrl}/loader.js`;
  if (id === 'pyodide') return `${sources.pyodideBaseUrl}pyodide.mjs`;
  return sources.clangWebcUrl;
}

export interface RuntimeRow {
  id: RuntimeId;
  ok: boolean;
  selfHosted: boolean;
  text: string;
}

/** `reached`: whether this browser got the probe file (undefined = not known yet). */
export function runtimeRow(
  item: RuntimeItem,
  sources: RuntimeSources,
  reached: boolean | undefined,
): RuntimeRow {
  const url = probeUrl(item.id, sources);
  const row = (ok: boolean, text: string, selfHosted = true) => ({ id: item.id, ok, selfHosted, text });
  if (!url.startsWith('/')) return row(false, `外部から取得（${new URL(url).host}）`, false);
  if (item.state === 'missing') return row(false, 'ファイルがありません');
  if (item.state === 'damaged') return row(false, 'ファイルが壊れているか、足りません');
  if (reached === false) return row(false, 'ファイルはありますが、ブラウザから取得できません');
  return row(true, 'このサーバーから配信中');
}

export function hostingSummary(rows: RuntimeRow[], hosting: Pick<RuntimeHosting, 'error'>): { ok: boolean; text: string } {
  if (rows.length === 0) return { ok: false, text: hosting.error ?? '状態を確認できませんでした。' };
  if (rows.every((r) => r.ok)) return { ok: true, text: 'セルフホストの設定は完了しています' };
  if (rows.every((r) => !r.selfHosted)) return { ok: false, text: 'セルフホストは使っていません（外部の配信元から取得する設定です）' };
  return { ok: false, text: `セルフホストできていないものが${rows.filter((r) => !r.ok).length}件あります` };
}

export function formatMegabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}
