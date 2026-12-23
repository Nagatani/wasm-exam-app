import { useEffect, useState } from 'react';
import { getModelCatalogEntry, type ModelPresetId } from '../ai/aiModelConfig';
import {
  isPresetModelCached,
  isWebGpuSupported,
  onWebLlmCacheChanged,
  prefetchWebLlmModel,
  unloadWebLlmEngine,
} from '../ai/webllmEngine';
import { useOnChange } from '../hooks/useOnChange';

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

  useOnChange(presetId, () => setError(null));
  useEffect(() => {
    let cancelled = false;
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
    <div className="callout callout--warning mb-2.5 px-3 py-2 text-xs">
      {downloading ? (
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-bold text-default">
              モデルをダウンロード中: {entry.label}（{Math.round(progress * 100)}%）
            </span>
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="btn btn--danger btn--sunken btn--xs"
            >
              中断
            </button>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded bg-border">
            <div
              className="h-full bg-accent transition-all"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
          {progressText && <p className="mt-1 text-2xs text-muted">{progressText}</p>}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-warning">
            <p className="font-bold">
              選択中のモデル（{entry.label} / {entry.approxSizeLabel}）は未ダウンロードです
            </p>
            <p className="mt-0.5 text-2xs opacity-90">
              このまま実行すると自動的にダウンロードされます。事前にダウンロードしておくこともできます。
            </p>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() => void handlePrefetch()}
            className="btn btn--primary btn--sm shrink-0 px-2.5"
          >
            事前ダウンロード
          </button>
        </div>
      )}
      {error && (
        <p className="mt-1.5 text-2xs text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
