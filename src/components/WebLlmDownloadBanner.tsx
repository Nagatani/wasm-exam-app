import { useEffect, useState } from 'react';
import { getModelCatalogEntry, type ModelPresetId } from '../ai/aiModelConfig';
import {
  isPresetModelCached,
  isWebGpuSupported,
  onWebLlmCacheChanged,
  prefetchWebLlmModel,
  unloadWebLlmEngine,
} from '../ai/webllmEngine';

export interface WebLlmDownloadBannerProps {
  presetId: ModelPresetId;
  disabled?: boolean;
  /** Keep the loaded engine in VRAM after prefetching (default: false for settings, true for active AI panels). */
  keepLoadedAfter?: boolean;
}

/**
 * Displays a compact notice whenever the currently selected WebLLM model is
 * not yet downloaded into the browser cache, with an inline pre-download
 * button and progress bar. Renders nothing once the model is cached.
 */
export function WebLlmDownloadBanner({
  presetId,
  disabled = false,
  keepLoadedAfter = true,
}: WebLlmDownloadBannerProps) {
  const [cached, setCached] = useState<boolean | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressText, setProgressText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const entry = getModelCatalogEntry(presetId);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    const check = () => {
      void isPresetModelCached(presetId).then((result) => {
        if (!cancelled) setCached(result);
      });
    };
    check();
    const unsubscribe = onWebLlmCacheChanged(check);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [presetId]);

  if (!isWebGpuSupported() || cached !== false) {
    return null;
  }

  async function handlePrefetch() {
    if (downloading || disabled) return;
    setDownloading(true);
    setProgress(0);
    setProgressText('ダウンロードを準備しています...');
    setError(null);
    try {
      await prefetchWebLlmModel(
        presetId,
        (report) => {
          setProgress(Math.max(0, Math.min(1, report.progress ?? 0)));
          setProgressText(report.text);
        },
        { unloadAfter: !keepLoadedAfter },
      );
      setCached(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'モデルのダウンロードに失敗しました。');
    } finally {
      setDownloading(false);
      setProgress(0);
      setProgressText('');
    }
  }

  async function handleCancel() {
    await unloadWebLlmEngine();
    setDownloading(false);
    setProgress(0);
    setProgressText('');
    setError('ダウンロードを中断しました。');
  }

  return (
    <div className="mb-2.5 rounded border border-mp-orange/60 bg-mp-orange/10 px-3 py-2 text-xs">
      {downloading ? (
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-bold text-mp-fg">
              モデルをダウンロード中: {entry.label}（{Math.round(progress * 100)}%）
            </span>
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="rounded border border-mp-red/50 bg-mp-bg px-2 py-0.5 text-[11px] font-semibold text-mp-red hover:bg-mp-red hover:text-mp-btn-fg"
            >
              中断
            </button>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded bg-mp-border">
            <div
              className="h-full bg-mp-cyan transition-all"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
          {progressText && <p className="mt-1 text-[11px] text-mp-muted">{progressText}</p>}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-mp-orange">
            <p className="font-bold">
              選択中のモデル（{entry.label} / {entry.approxSizeLabel}）は未ダウンロードです
            </p>
            <p className="mt-0.5 text-[11px] opacity-90">
              このまま実行すると自動的にダウンロードされます。事前にダウンロードしておくこともできます。
            </p>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() => void handlePrefetch()}
            className="shrink-0 rounded bg-mp-cyan px-2.5 py-1 text-xs font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
          >
            事前ダウンロード
          </button>
        </div>
      )}
      {error && (
        <p className="mt-1.5 text-[11px] text-mp-red" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
