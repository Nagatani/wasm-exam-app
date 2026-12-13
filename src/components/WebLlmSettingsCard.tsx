import { useCallback, useEffect, useState } from 'react';
import {
  formatByteSize,
  getModelCatalogEntry,
  getSelectedModelPresetId,
  MODEL_CATALOG,
  onModelPresetChanged,
  setSelectedModelPresetId,
  type ModelCatalogEntry,
  type ModelPresetId,
  type ModelScope,
} from '../ai/aiModelConfig';
import {
  clearAllCatalogModelCaches,
  clearPresetModelCache,
  diagnoseWebGpu,
  isWebGpuSupported,
  onWebLlmCacheChanged,
  prefetchWebLlmModel,
  unloadWebLlmEngine,
  type WebGpuDiagnostics,
} from '../ai/webllmEngine';
import { ConfirmDialog } from './ConfirmDialog';

export interface WebLlmSettingsCardProps {
  sectionTitle: string;
  enableButtonLabel: string;
  unsupportedMessage: string;
  cautionMessage: (modelSizeLabel: string) => string;
  notDownloadedMessage: string;
  deleteConfirmMessage: string;
  isFeatureEnabled: () => boolean;
  setFeatureEnabled: (enabled: boolean) => void;
  modelScope?: ModelScope;
}

const RECOMMENDED_MODELS = MODEL_CATALOG.filter((m) => m.category === 'recommended');
const ALTERNATIVE_MODELS = MODEL_CATALOG.filter((m) => m.category === 'alternative');

/**
 * Shared opt-in / model-catalog / pre-download / WebGPU-diagnostics /
 * cache-deletion UI for WebLLM-backed features (AiAssistSettings for teachers,
 * AiHintSettings for students).
 *
 * Each caller keeps its own separate localStorage opt-in key and independent
 * per-scope model selection while sharing the underlying browser cache and
 * engine lifecycle. Only ever imported from React.lazy-loaded settings
 * wrappers so @mlc-ai/web-llm never enters the main bundle.
 */
export function WebLlmSettingsCard({
  sectionTitle,
  enableButtonLabel,
  unsupportedMessage,
  cautionMessage,
  notDownloadedMessage,
  deleteConfirmMessage,
  isFeatureEnabled,
  setFeatureEnabled,
  modelScope = 'default',
}: WebLlmSettingsCardProps) {
  const [enabled, setEnabled] = useState(isFeatureEnabled);
  const [selectedPresetId, setSelectedPresetIdState] = useState<ModelPresetId>(() =>
    getSelectedModelPresetId(modelScope),
  );
  const [showAlternatives, setShowAlternatives] = useState(() => {
    const initial = getSelectedModelPresetId(modelScope);
    return getModelCatalogEntry(initial).category === 'alternative';
  });
  const [previousCachedPresetId, setPreviousCachedPresetId] = useState<ModelPresetId | null>(null);
  const [clearingPresetId, setClearingPresetId] = useState<ModelPresetId | null>(null);
  const [downloadingPresetId, setDownloadingPresetId] = useState<ModelPresetId | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number>(0);
  const [downloadText, setDownloadText] = useState<string>('');
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [showCaution, setShowCaution] = useState(false);
  const [diagnostics, setDiagnostics] = useState<WebGpuDiagnostics | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const supported = isWebGpuSupported();
  const activePreset = getModelCatalogEntry(selectedPresetId);

  const runDiagnostics = useCallback(
    async (presetId: ModelPresetId) => {
      setDiagnosing(true);
      try {
        const result = await diagnoseWebGpu({ presetId, scope: modelScope });
        setDiagnostics(result);
      } finally {
        setDiagnosing(false);
      }
    },
    [modelScope],
  );

  useEffect(() => {
    return onModelPresetChanged(() => {
      const next = getSelectedModelPresetId(modelScope);
      setSelectedPresetIdState(next);
      if (getModelCatalogEntry(next).category === 'alternative') {
        setShowAlternatives(true);
      }
    });
  }, [modelScope]);

  useEffect(() => {
    return onWebLlmCacheChanged(() => {
      void runDiagnostics(selectedPresetId);
    });
  }, [runDiagnostics, selectedPresetId]);

  useEffect(() => {
    let cancelled = false;
    setDiagnosing(true);
    diagnoseWebGpu({ presetId: selectedPresetId, scope: modelScope })
      .then((result) => {
        if (!cancelled) {
          setDiagnostics(result);
          const hasCachedAlternative = ALTERNATIVE_MODELS.some(
            (m) => result.cachedByPresetId[m.id],
          );
          if (hasCachedAlternative) {
            setShowAlternatives(true);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setDiagnosing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPresetId, enabled, modelScope]);

  function handleEnable() {
    setFeatureEnabled(true);
    setEnabled(true);
    setShowCaution(false);
  }

  function handleDisable() {
    setFeatureEnabled(false);
    setEnabled(false);
  }

  function handleSelectPreset(nextPresetId: ModelPresetId) {
    if (nextPresetId === selectedPresetId) return;
    const prevPresetId = selectedPresetId;
    setSelectedModelPresetId(nextPresetId, modelScope);
    setSelectedPresetIdState(nextPresetId);
    setDownloadError(null);
    if (diagnostics?.cachedByPresetId[prevPresetId]) {
      setPreviousCachedPresetId(prevPresetId);
    } else {
      setPreviousCachedPresetId(null);
    }
  }

  async function handlePrefetchPreset(presetId: ModelPresetId) {
    if (downloadingPresetId !== null || clearingPresetId !== null || clearing) return;
    setDownloadingPresetId(presetId);
    setDownloadProgress(0);
    setDownloadText('ダウンロードを準備しています...');
    setDownloadError(null);
    try {
      await prefetchWebLlmModel(
        presetId,
        (report) => {
          setDownloadProgress(Math.max(0, Math.min(1, report.progress ?? 0)));
          setDownloadText(report.text);
        },
        { unloadAfter: true },
      );
      await runDiagnostics(selectedPresetId);
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'モデルの事前ダウンロードに失敗しました。',
      );
    } finally {
      setDownloadingPresetId(null);
      setDownloadProgress(0);
      setDownloadText('');
    }
  }

  async function handleCancelPrefetch() {
    await unloadWebLlmEngine();
    setDownloadingPresetId(null);
    setDownloadProgress(0);
    setDownloadText('');
    setDownloadError('事前ダウンロードを中断しました。');
    await runDiagnostics(selectedPresetId);
  }

  async function handleClearSinglePresetCache(presetId: ModelPresetId) {
    setClearingPresetId(presetId);
    setDownloadError(null);
    try {
      await clearPresetModelCache(presetId);
      if (previousCachedPresetId === presetId) {
        setPreviousCachedPresetId(null);
      }
      await runDiagnostics(selectedPresetId);
    } finally {
      setClearingPresetId(null);
    }
  }

  async function handleClearCache() {
    setClearing(true);
    setDownloadError(null);
    try {
      await clearAllCatalogModelCaches();
    } finally {
      setClearing(false);
      setFeatureEnabled(false);
      setEnabled(false);
      setPreviousCachedPresetId(null);
      setDeleteConfirmOpen(false);
      await runDiagnostics(selectedPresetId);
    }
  }

  const busyAny = downloadingPresetId !== null || clearingPresetId !== null || clearing;

  const isSelectedCached = diagnostics?.cachedByPresetId[selectedPresetId] ?? false;

  const lowStorageWarning =
    diagnostics !== null &&
    diagnostics.storageAvailableBytes !== null &&
    !isSelectedCached &&
    diagnostics.storageAvailableBytes < activePreset.approxSizeBytes;

  const cachedModels = MODEL_CATALOG.filter((m) => diagnostics?.cachedByPresetId[m.id]);

  const cachedAlternativeCount = ALTERNATIVE_MODELS.filter(
    (m) => diagnostics?.cachedByPresetId[m.id],
  ).length;

  function renderModelCard(entry: ModelCatalogEntry) {
    const isSelected = entry.id === selectedPresetId;
    const isCached = diagnostics?.cachedByPresetId[entry.id] ?? false;
    const isClearingThis = clearingPresetId === entry.id;
    const isDownloadingThis = downloadingPresetId === entry.id;
    return (
      <div
        key={entry.id}
        className={`flex flex-col justify-between rounded border px-2.5 py-2 text-left text-xs transition-colors ${
          isSelected
            ? 'border-mp-cyan bg-mp-cyan/10 text-mp-fg'
            : 'border-mp-border bg-mp-bg text-mp-muted hover:bg-mp-surface-hover'
        }`}
      >
        <button
          type="button"
          aria-pressed={isSelected}
          disabled={busyAny}
          onClick={() => handleSelectPreset(entry.id)}
          className="w-full text-left disabled:opacity-60"
        >
          <div className="flex items-start justify-between gap-1">
            <span className="font-bold text-mp-fg">{entry.label}</span>
            <span className="shrink-0 text-[11px] text-mp-muted">{entry.approxSizeLabel}</span>
          </div>
          {entry.badge && (
            <span className="mt-1 inline-block rounded bg-mp-cyan/15 px-1.5 py-0.5 text-[10px] font-semibold text-mp-cyan">
              {entry.badge}
            </span>
          )}
          <p className="mt-1 text-[11px] text-mp-muted">{entry.description}</p>
        </button>
        <div className="mt-1.5 flex items-center justify-between gap-1 pt-1 text-[11px]">
          {isCached ? (
            <span className="font-semibold text-mp-green">● ダウンロード済み</span>
          ) : isDownloadingThis ? (
            <span className="font-semibold text-mp-cyan">
              ↓ 取得中 ({Math.round(downloadProgress * 100)}%)
            </span>
          ) : (
            <span className="text-mp-orange">○ 未ダウンロード</span>
          )}
          {isCached ? (
            <button
              type="button"
              disabled={busyAny}
              onClick={() => void handleClearSinglePresetCache(entry.id)}
              className="rounded border border-mp-border px-1.5 py-0.5 text-[10px] text-mp-muted hover:border-mp-red/50 hover:text-mp-red disabled:opacity-50"
            >
              {isClearingThis ? '削除中...' : '削除'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAny || diagnostics?.hasAdapter === false}
              onClick={() => void handlePrefetchPreset(entry.id)}
              className="rounded border border-mp-cyan/50 px-1.5 py-0.5 text-[10px] font-semibold text-mp-cyan hover:bg-mp-cyan hover:text-mp-btn-fg disabled:opacity-50"
            >
              {isDownloadingThis ? '取得中...' : '事前DL'}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mb-4">
      <p className="mb-1 text-xs font-bold text-mp-muted">{sectionTitle}</p>

      {!supported ? (
        <p className="rounded border border-mp-border bg-mp-bg px-3 py-2 text-xs text-mp-muted">
          {unsupportedMessage}
        </p>
      ) : (
        <>
          <button
            type="button"
            onClick={enabled ? handleDisable : () => setShowCaution(true)}
            className={`w-full rounded border px-3 py-1.5 text-left text-sm ${
              enabled
                ? 'border-mp-green/50 bg-mp-green/10 text-mp-green'
                : 'border-mp-border bg-mp-bg hover:bg-mp-surface-hover'
            }`}
          >
            {enabled ? '✓ 有効（クリックでオフ）' : enableButtonLabel}
          </button>

          {showCaution && (
            <div className="mt-2 rounded border border-mp-orange bg-mp-orange/10 px-3 py-2 text-xs text-mp-orange">
              <p className="mb-2">{cautionMessage(activePreset.approxSizeLabel)}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleEnable}
                  className="rounded bg-mp-cyan px-3 py-1 text-xs font-bold text-mp-btn-fg hover:opacity-90"
                >
                  有効にする
                </button>
                <button
                  type="button"
                  onClick={() => setShowCaution(false)}
                  className="rounded border border-mp-border bg-mp-bg px-3 py-1 text-xs hover:bg-mp-surface-hover"
                >
                  キャンセル
                </button>
              </div>
            </div>
          )}

          {/* Selected model not-downloaded banner & quick pre-download */}
          {diagnostics !== null && !isSelectedCached && downloadingPresetId === null && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded border border-mp-orange/60 bg-mp-orange/10 px-3 py-2 text-xs text-mp-orange">
              <div>
                <p className="font-bold">
                  選択中のモデル（{activePreset.label} / {activePreset.approxSizeLabel}
                  ）は未ダウンロードです
                </p>
                <p className="mt-0.5 text-[11px] opacity-90">{notDownloadedMessage}</p>
              </div>
              <button
                type="button"
                disabled={busyAny || !diagnostics.hasAdapter}
                onClick={() => void handlePrefetchPreset(selectedPresetId)}
                className="shrink-0 rounded bg-mp-cyan px-2.5 py-1 text-xs font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
              >
                今すぐ事前ダウンロード
              </button>
            </div>
          )}

          {/* Active pre-download progress */}
          {downloadingPresetId !== null && (
            <div className="mt-2 rounded border border-mp-cyan/60 bg-mp-cyan/10 px-3 py-2 text-xs">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="font-bold text-mp-fg">
                  事前ダウンロード中: {getModelCatalogEntry(downloadingPresetId).label}（
                  {Math.round(downloadProgress * 100)}%）
                </span>
                <button
                  type="button"
                  onClick={() => void handleCancelPrefetch()}
                  className="rounded border border-mp-red/50 bg-mp-bg px-2 py-0.5 text-[11px] font-semibold text-mp-red hover:bg-mp-red hover:text-mp-btn-fg"
                >
                  中断
                </button>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded bg-mp-border">
                <div
                  className="h-full bg-mp-cyan transition-all"
                  style={{ width: `${Math.round(downloadProgress * 100)}%` }}
                />
              </div>
              {downloadText && <p className="mt-1 text-[11px] text-mp-muted">{downloadText}</p>}
            </div>
          )}

          {downloadError && (
            <p className="mt-2 text-xs text-mp-red" role="alert">
              {downloadError}
            </p>
          )}

          {/* Recommended model selector */}
          <div className="mt-3">
            <p className="mb-1.5 text-xs font-bold text-mp-muted">
              使用モデル（推奨：Qwen3.5 シリーズ）
            </p>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              {RECOMMENDED_MODELS.map((entry) => renderModelCard(entry))}
            </div>

            {/* Alternative models toggle */}
            <div className="mt-2">
              <button
                type="button"
                aria-expanded={showAlternatives}
                onClick={() => setShowAlternatives((v) => !v)}
                className="text-xs font-semibold text-mp-cyan hover:underline"
              >
                {showAlternatives
                  ? '▾ その他のモデルを隠す'
                  : `▸ その他のモデルを表示（${ALTERNATIVE_MODELS.length}種${
                      cachedAlternativeCount > 0 ? `・${cachedAlternativeCount}件ダウンロード済み` : ''
                    }）`}
              </button>
              {showAlternatives && (
                <div className="mt-1.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {ALTERNATIVE_MODELS.map((entry) => renderModelCard(entry))}
                </div>
              )}
            </div>
          </div>

          {previousCachedPresetId && (
            <div className="mt-2 rounded border border-mp-orange bg-mp-orange/10 px-3 py-2 text-xs text-mp-orange">
              <p className="mb-2">
                前に選択していたモデル（{getModelCatalogEntry(previousCachedPresetId).label}
                ）のキャッシュがこのブラウザに残っています。空き容量を確保するために削除しますか？
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyAny}
                  onClick={() => void handleClearSinglePresetCache(previousCachedPresetId)}
                  className="rounded bg-mp-orange px-2.5 py-1 text-xs font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
                >
                  {clearingPresetId === previousCachedPresetId ? '削除中...' : '旧キャッシュを削除'}
                </button>
                <button
                  type="button"
                  disabled={busyAny}
                  onClick={() => setPreviousCachedPresetId(null)}
                  className="rounded border border-mp-border bg-mp-bg px-2.5 py-1 text-xs text-mp-fg hover:bg-mp-surface-hover"
                >
                  残しておく
                </button>
              </div>
            </div>
          )}

          {/* Downloaded models summary & individual deletion */}
          {cachedModels.length > 0 && (
            <div className="mt-3 rounded border border-mp-border bg-mp-bg px-3 py-2 text-xs">
              <p className="mb-1.5 font-bold text-mp-fg">
                ダウンロード済みモデル（{cachedModels.length}件）
              </p>
              <p className="mb-1.5 text-[11px] text-mp-muted">
                モデルはこのブラウザ全体で共有されます。削除すると、同じブラウザを使うほかのアカウント（AI作問サポート・AIヒント）からも消えます。
              </p>
              <ul className="space-y-1">
                {cachedModels.map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-2">
                    <span className="text-mp-fg">
                      {entry.label}{' '}
                      <span className="text-[11px] text-mp-muted">({entry.approxSizeLabel})</span>
                      {entry.id === selectedPresetId && (
                        <span className="ml-1.5 rounded bg-mp-cyan/15 px-1 py-0.5 text-[10px] font-semibold text-mp-cyan">
                          使用中
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      disabled={busyAny}
                      onClick={() => void handleClearSinglePresetCache(entry.id)}
                      className="shrink-0 rounded border border-mp-red/50 px-2 py-0.5 text-[11px] font-semibold text-mp-red hover:bg-mp-red hover:text-mp-btn-fg disabled:opacity-50"
                    >
                      {clearingPresetId === entry.id ? '削除中...' : '削除'}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* WebGPU & storage diagnostics */}
          <div className="mt-3 rounded border border-mp-border bg-mp-bg px-3 py-2 text-xs text-mp-muted">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-bold text-mp-fg">WebGPU・キャッシュ診断</span>
              <button
                type="button"
                disabled={diagnosing}
                onClick={() => void runDiagnostics(selectedPresetId)}
                className="rounded border border-mp-border bg-mp-surface px-2 py-0.5 text-[11px] text-mp-fg hover:bg-mp-surface-hover disabled:opacity-50"
              >
                {diagnosing ? '診断中...' : '再診断'}
              </button>
            </div>
            {diagnostics ? (
              <dl className="space-y-1">
                <div className="flex justify-between gap-2">
                  <dt>WebGPU アダプタ</dt>
                  <dd className={diagnostics.hasAdapter ? 'text-mp-green' : 'text-mp-red'}>
                    {diagnostics.hasAdapter ? '利用可能' : '取得できませんでした'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>shader-f16</dt>
                  <dd className={diagnostics.supportsShaderF16 ? 'text-mp-green' : 'text-mp-orange'}>
                    {diagnostics.supportsShaderF16
                      ? '対応（q4f16_1）'
                      : '非対応（q4f32_1 へ自動フォールバック）'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>最大ストレージバッファ</dt>
                  <dd className="text-mp-fg">
                    {diagnostics.maxStorageBufferBindingSize !== null
                      ? formatByteSize(diagnostics.maxStorageBufferBindingSize)
                      : '不明'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>ブラウザ空き容量（概算）</dt>
                  <dd className={lowStorageWarning ? 'font-semibold text-mp-orange' : 'text-mp-fg'}>
                    {diagnostics.storageAvailableBytes !== null
                      ? `${formatByteSize(diagnostics.storageAvailableBytes)}（使用量: ${
                          diagnostics.storageUsageBytes !== null
                            ? formatByteSize(diagnostics.storageUsageBytes)
                            : '不明'
                        }）`
                      : '取得できませんでした'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>選択中モデル</dt>
                  <dd
                    className="truncate font-mono text-[11px] text-mp-fg"
                    title={diagnostics.resolvedModelId}
                  >
                    {diagnostics.resolvedModelId}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>キャッシュ状態</dt>
                  <dd className={isSelectedCached ? 'text-mp-green' : 'text-mp-orange'}>
                    {isSelectedCached ? 'ダウンロード済み' : '未ダウンロード'}
                  </dd>
                </div>
              </dl>
            ) : (
              <p>診断情報を取得しています...</p>
            )}
            {lowStorageWarning && (
              <p className="mt-1.5 text-mp-orange">
                ⚠️ 空き容量が選択中モデル（{activePreset.approxSizeLabel}
                ）より少ない可能性があります。より軽量なモデル（Qwen3.5 2B や Qwen2.5-Coder
                1.5B）の利用をご検討ください。
              </p>
            )}
          </div>

          {enabled && !showCaution && cachedModels.length > 0 && (
            <div className="mt-2 space-y-1 text-xs text-mp-muted">
              <button
                type="button"
                disabled={busyAny}
                onClick={() => setDeleteConfirmOpen(true)}
                className="rounded border border-mp-red/50 px-2 py-1 font-semibold text-mp-red hover:bg-mp-red hover:text-mp-btn-fg disabled:opacity-50"
              >
                ダウンロード済みモデルをすべて削除してオフにする
              </button>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="AIモデルを削除"
        message={deleteConfirmMessage}
        confirmLabel={clearing ? '削除中...' : '削除する'}
        onConfirm={handleClearCache}
        onCancel={() => setDeleteConfirmOpen(false)}
      />
    </div>
  );
}
