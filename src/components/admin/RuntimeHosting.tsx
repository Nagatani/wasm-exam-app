import { useEffect, useState } from 'react';
import type { RuntimeHosting as Hosting } from '../../../shared/apiTypes';
import { resolveWebLlmMirrorBases } from '../../ai/aiModelConfig';
import { getRuntimeHosting, refreshRuntimes } from '../../api/admin';
import { ApiError } from '../../api/client';
import { formatDateTime } from '../../lib/datetime';
import {
  BUNDLED,
  formatMegabytes,
  hostingSummary,
  probeUrl,
  RUNTIME_INFO,
  runtimeRow,
  type RuntimeId,
} from '../../lib/runtimeHosting';
import { RUNTIME_SOURCES } from '../../runner/runtimeSources';

const POLL_MS = 2000;

async function reachable(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { method: 'HEAD', cache: 'no-store' })).ok;
  } catch {
    return false;
  }
}

/** 実行環境の配信: which libraries come from this server, and whether they are complete. */
export function RuntimeHosting() {
  const [hosting, setHosting] = useState<Hosting<string> | null>(null);
  const [reached, setReached] = useState<Partial<Record<RuntimeId, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const running = hosting?.running ?? false;
  const checkedAt = hosting?.checkedAt;

  const adopt = (load: Promise<Hosting<string>>) =>
    load
      .then((h) => {
        setHosting(h);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : '状態を確認できませんでした。'));

  useEffect(() => {
    void adopt(getRuntimeHosting());
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void adopt(getRuntimeHosting()), POLL_MS);
    return () => clearInterval(timer);
  }, [running]);

  // Again after each check: what this browser gets, through whatever is in front of the server.
  useEffect(() => {
    if (!checkedAt) return;
    let current = true;
    for (const id of Object.keys(RUNTIME_INFO) as RuntimeId[]) {
      const url = probeUrl(id, RUNTIME_SOURCES);
      if (url.startsWith('/')) void reachable(url).then((ok) => current && setReached((prev) => ({ ...prev, [id]: ok })));
    }
    return () => {
      current = false;
    };
  }, [checkedAt]);

  async function refresh() {
    setStarting(true);
    await adopt(refreshRuntimes());
    setStarting(false);
  }

  if (!hosting) {
    return error ? (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    ) : (
      <p className="text-sm text-muted">確認しています...</p>
    );
  }

  const rows = hosting.items.map((item) => ({ item, ...runtimeRow(item, RUNTIME_SOURCES, reached[item.id]) }));
  const summary = hostingSummary(rows, hosting);
  const { modelBaseUrl } = resolveWebLlmMirrorBases();

  return (
    <div className="space-y-4 text-sm">
      <p role="status" className={`font-bold ${summary.ok ? 'text-success' : 'text-caution'}`}>
        {summary.ok ? '✓' : '⚠'} {summary.text}
      </p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-max border-collapse text-sm">
          <caption className="sr-only">ライブラリごとの配信元と状態</caption>
          <thead>
            <tr className="border-b border-default text-left text-xs text-muted">
              <th scope="col" className="py-1 pr-4 font-normal">ライブラリ</th>
              <th scope="col" className="py-1 pr-4 font-normal">用途</th>
              <th scope="col" className="py-1 pr-4 font-normal">版</th>
              <th scope="col" className="py-1 pr-4 font-normal">状態</th>
              <th scope="col" className="py-1 pr-4 font-normal">サーバーにあるファイル</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item, ok, text }) => (
              <tr key={item.id} className="border-b border-faint align-top">
                <th scope="row" className="py-1 pr-4 text-left">{RUNTIME_INFO[item.id].label}</th>
                <td className="py-1 pr-4">{RUNTIME_INFO[item.id].use}</td>
                <td className="py-1 pr-4 tabular-nums">{item.version}</td>
                <td className="py-1 pr-4">
                  <span className={ok ? 'text-success' : 'text-caution'}>
                    {ok ? '✓' : '⚠'} {text}
                  </span>
                  {item.error && <span className="block break-all text-xs text-danger">取得に失敗：{item.error}</span>}
                </td>
                <td className="py-1 pr-4">{item.files > 0 ? `${item.files}個・${formatMegabytes(item.bytes)}` : 'なし'}</td>
              </tr>
            ))}
            {BUNDLED.map(({ label, use }) => (
              <tr key={label} className="border-b border-faint align-top">
                <th scope="row" className="py-1 pr-4 text-left">{label}</th>
                <td className="py-1 pr-4">{use}</td>
                <td className="py-1 pr-4">—</td>
                <td className="py-1 pr-4">
                  <span className="text-success">✓ アプリに同梱</span>
                </td>
                <td className="py-1 pr-4">—</td>
              </tr>
            ))}
            <tr className="align-top">
              <th scope="row" className="py-1 pr-4 text-left">AIモデル</th>
              <td className="py-1 pr-4">AI機能（有効にした人だけ）</td>
              <td className="py-1 pr-4">—</td>
              <td className="py-1 pr-4">{modelBaseUrl ? `学内ミラーから取得（${modelBaseUrl}）` : '外部から取得（Hugging Face）'}</td>
              <td className="py-1 pr-4">対象外</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn--primary" disabled={running || starting} onClick={() => void refresh()}>
          {running || starting ? '確認・取得しています...' : '今すぐ確認して、足りないものを取得'}
        </button>
        {checkedAt && <span className="text-xs text-muted">最終確認：{formatDateTime(checkedAt)}</span>}
      </div>
      {(error ?? hosting.error) && (
        <p role="alert" className="text-danger">
          {error ?? hosting.error}
        </p>
      )}
      <p className="text-xs text-muted">
        {hosting.selfHosted && hosting.intervalHours > 0
          ? `サーバーの起動時と${hosting.intervalHours}時間ごとに自動で照合し、欠けているものや壊れているものだけを取り直します。`
          : '自動の確認はオフです。'}
        ライブラリの版は、採点サーバーと同じ動きになるように固定しています。新しい版は、アプリを更新したときに取得します。
      </p>
    </div>
  );
}
