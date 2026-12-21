import {
  CreateWebWorkerMLCEngine,
  deleteModelAllInfoInCache,
  hasModelInCache,
  prebuiltAppConfig,
  type AppConfig,
  type InitProgressReport,
  type MLCEngineInterface,
} from '@mlc-ai/web-llm';
import {
  getAllCatalogModelIds,
  getCatalogPresetModelIds,
  getSelectedModelPresetId,
  isThinkingModelId,
  MODEL_CATALOG,
  resolveModelIdForPreset,
  resolveWebLlmMirrorBases,
  rewriteWebLlmModelRecord,
  stripThinkingBlocks,
  type ModelPresetId,
  type ModelScope,
} from './aiModelConfig';
import { PromptTooLongError } from './promptBudget';
import { screenWakeLock } from '../lib/screenWakeLock';
import {
  GenerationAbortedError,
  isContextWindowExceeded,
  isGenerationAbortedError,
  requestStructuredJsonWith,
  withTruncationNote,
  stripMarkdownCodeFence,
  type StructuredJsonRequestOptions,
} from './structuredJson';

function buildWebLlmAppConfig(): AppConfig {
  const bases = resolveWebLlmMirrorBases();
  if (!bases.modelBaseUrl && !bases.wasmBaseUrl) {
    return prebuiltAppConfig;
  }
  return {
    ...prebuiltAppConfig,
    model_list: prebuiltAppConfig.model_list.map((record) =>
      rewriteWebLlmModelRecord(record, bases),
    ),
  };
}

const webLlmAppConfig: AppConfig = buildWebLlmAppConfig();

// Automatically unload the engine after 5 minutes of inactivity so the browser
// does not hold multi-GB GPU VRAM indefinitely after a single generation.
const IDLE_UNLOAD_MS = 5 * 60 * 1000;

export type WebLlmEngineState = 'idle' | 'loading' | 'ready' | 'error';

// Minimal structural types for WebGPU APIs (tsconfig lib is ES2023 + DOM,
// which does not include @webgpu/types).
interface WebGpuAdapterLike {
  readonly features: { has(feature: string): boolean };
  readonly limits: { readonly maxStorageBufferBindingSize?: number };
}

interface WebGpuLike {
  requestAdapter(): Promise<WebGpuAdapterLike | null>;
}

interface NavigatorWithGpu {
  readonly gpu?: WebGpuLike;
}

export interface WebGpuDiagnostics {
  hasNavigatorGpu: boolean;
  hasAdapter: boolean;
  supportsShaderF16: boolean;
  maxStorageBufferBindingSize: number | null;
  storageUsageBytes: number | null;
  storageQuotaBytes: number | null;
  storageAvailableBytes: number | null;
  selectedPresetId: ModelPresetId;
  resolvedModelId: string;
  cachedByPresetId: Record<ModelPresetId, boolean>;
  cachedModelIds: string[];
}

export interface LoadWebLlmOptions {
  explicitModelId?: string;
  presetId?: ModelPresetId;
  scope?: ModelScope;
}

export { GenerationAbortedError, isGenerationAbortedError, stripMarkdownCodeFence };
export type { StructuredJsonRequestOptions };

export function isWebGpuSupported(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

async function requestWebGpuAdapter(): Promise<WebGpuAdapterLike | null> {
  if (typeof navigator === 'undefined') return null;
  const gpu = (navigator as NavigatorWithGpu).gpu;
  if (!gpu?.requestAdapter) return null;
  try {
    return await gpu.requestAdapter();
  } catch {
    return null;
  }
}

let shaderF16Promise: Promise<boolean> | null = null;

function detectShaderF16Support(): Promise<boolean> {
  if (!shaderF16Promise) {
    shaderF16Promise = requestWebGpuAdapter().then((adapter) =>
      adapter ? adapter.features.has('shader-f16') : false,
    );
  }
  return shaderF16Promise;
}

export async function resolveActiveModelId(options?: {
  presetId?: ModelPresetId;
  scope?: ModelScope;
}): Promise<string> {
  const selectedPresetId = options?.presetId ?? getSelectedModelPresetId(options?.scope ?? 'default');
  const supportsF16 = await detectShaderF16Support();
  return resolveModelIdForPreset(selectedPresetId, supportsF16);
}

async function safeHasModelInCache(modelId: string): Promise<boolean> {
  try {
    return await hasModelInCache(modelId, webLlmAppConfig);
  } catch {
    return false;
  }
}

const CACHE_CHANGE_EVENT = 'wasm-exam-webllm-cache-changed';

function notifyCacheChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(CACHE_CHANGE_EVENT));
  }
}

export function onWebLlmCacheChanged(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(CACHE_CHANGE_EVENT, handler);
  return () => window.removeEventListener(CACHE_CHANGE_EVENT, handler);
}

/**
 * Checks whether either the `q4f16_1` or `q4f32_1` weights for a single
 * catalog preset are currently stored in the browser cache.
 */
export async function isPresetModelCached(presetId: ModelPresetId): Promise<boolean> {
  const [f16Id, f32Id] = getCatalogPresetModelIds(presetId);
  const [f16Cached, f32Cached] = await Promise.all([
    safeHasModelInCache(f16Id),
    safeHasModelInCache(f32Id),
  ]);
  return f16Cached || f32Cached;
}

/**
 * Returns the set of catalog preset IDs currently cached in this browser.
 */
export async function getCachedPresetIds(): Promise<Set<ModelPresetId>> {
  const allIds = getAllCatalogModelIds();
  const checks = await Promise.all(
    allIds.map(async (id) => ({ id, cached: await safeHasModelInCache(id) })),
  );
  const cachedModelIds = new Set(checks.filter((c) => c.cached).map((c) => c.id));
  const result = new Set<ModelPresetId>();
  for (const entry of MODEL_CATALOG) {
    if (cachedModelIds.has(entry.f16ModelId) || cachedModelIds.has(entry.f32ModelId)) {
      result.add(entry.id);
    }
  }
  return result;
}

/**
 * Inspects WebGPU adapter capabilities (`shader-f16`,
 * `maxStorageBufferBindingSize`), browser storage quota/usage, and which
 * catalog models are currently cached via WebLLM's `hasModelInCache()`.
 */
export async function diagnoseWebGpu(options?: {
  presetId?: ModelPresetId;
  scope?: ModelScope;
}): Promise<WebGpuDiagnostics> {
  const hasNavigatorGpu = isWebGpuSupported();
  const adapter = hasNavigatorGpu ? await requestWebGpuAdapter() : null;
  const hasAdapter = adapter !== null;
  const supportsShaderF16 = adapter ? adapter.features.has('shader-f16') : false;
  const maxStorageBufferBindingSize =
    adapter && typeof adapter.limits.maxStorageBufferBindingSize === 'number'
      ? adapter.limits.maxStorageBufferBindingSize
      : null;

  let storageUsageBytes: number | null = null;
  let storageQuotaBytes: number | null = null;
  let storageAvailableBytes: number | null = null;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      storageUsageBytes = estimate.usage ?? null;
      storageQuotaBytes = estimate.quota ?? null;
      if (storageQuotaBytes !== null && storageUsageBytes !== null) {
        storageAvailableBytes = Math.max(0, storageQuotaBytes - storageUsageBytes);
      }
    } catch {
      /* storage estimate unavailable (e.g. restricted browsing context) */
    }
  }

  const selectedPresetId =
    options?.presetId ?? getSelectedModelPresetId(options?.scope ?? 'default');
  const resolvedModelId = resolveModelIdForPreset(selectedPresetId, supportsShaderF16);

  const allIds = getAllCatalogModelIds();
  const cacheChecks = await Promise.all(
    allIds.map(async (id) => ({ id, cached: await safeHasModelInCache(id) })),
  );
  const cachedSet = new Set(cacheChecks.filter((c) => c.cached).map((c) => c.id));
  const cachedModelIds = [...cachedSet];

  const cachedByPresetId = {} as Record<ModelPresetId, boolean>;
  for (const entry of MODEL_CATALOG) {
    cachedByPresetId[entry.id] =
      cachedSet.has(entry.f16ModelId) || cachedSet.has(entry.f32ModelId);
  }

  return {
    hasNavigatorGpu,
    hasAdapter,
    supportsShaderF16,
    maxStorageBufferBindingSize,
    storageUsageBytes,
    storageQuotaBytes,
    storageAvailableBytes,
    selectedPresetId,
    resolvedModelId,
    cachedByPresetId,
    cachedModelIds,
  };
}

let state: WebLlmEngineState = 'idle';
let enginePromise: Promise<MLCEngineInterface> | null = null;
let loadedEngine: MLCEngineInterface | null = null;
let loadedModelId: string | null = null;
let activeWorker: Worker | null = null;
let activeGenerations = 0;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let lifecycleHookInstalled = false;
// While a model is loading or loaded (until the idle unload), the screen is
// kept awake: a sleeping display can put the computer to sleep, and WebGPU
// then loses its device and the model with it.
let releaseWakeLock: (() => void) | null = null;

function syncWakeLock(): void {
  if (enginePromise && !releaseWakeLock) {
    releaseWakeLock = screenWakeLock.hold();
  } else if (!enginePromise && releaseWakeLock) {
    releaseWakeLock();
    releaseWakeLock = null;
  }
}

const progressListeners = new Set<(report: InitProgressReport) => void>();

export function getWebLlmState(): WebLlmEngineState {
  return state;
}

export function getLoadedModelId(): string | null {
  return loadedModelId;
}

/**
 * Returns WebLLM `extra_body` options for hybrid thinking models (Qwen3,
 * Qwen3.5, etc.). Defaults to `{ enable_thinking: false }` so JSON schema
 * constrained generation and tight `max_tokens` streaming responses do not
 * spend their token budget on `<think>...</think>` blocks.
 */
function getWebLlmExtraBody(options?: {
  enableThinking?: boolean;
  modelId?: string | null;
}): { enable_thinking?: boolean } | undefined {
  const targetModelId = options?.modelId ?? loadedModelId;
  if (!targetModelId || !isThinkingModelId(targetModelId)) {
    return undefined;
  }
  return { enable_thinking: options?.enableThinking ?? false };
}

function clearIdleTimer(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleUnload(): void {
  clearIdleTimer();
  if (activeGenerations > 0 || !loadedEngine) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (activeGenerations === 0 && loadedEngine) {
      void unloadWebLlmEngine();
    }
  }, IDLE_UNLOAD_MS);
}

function ensureLifecycleHook(): void {
  if (lifecycleHookInstalled || typeof window === 'undefined') return;
  lifecycleHookInstalled = true;
  window.addEventListener('pagehide', () => {
    void unloadWebLlmEngine();
  });
}

const LOAD_FAILURE_MESSAGE =
  'AIモデルの読み込みに失敗しました。ネットワーク環境を確認するか、しばらくしてから再度お試しください。';

/**
 * Downloads (first call only — memoized) and initializes the WebLLM engine in
 * a dedicated ES module worker. When no explicit model ID / preset is passed,
 * uses the user's selected preset for `scope` from `localStorage` and
 * automatically falls back to `q4f32_1` if the GPU adapter lacks `shader-f16`.
 */
export async function loadWebLlmEngine(
  onProgress?: (report: InitProgressReport) => void,
  modelOptions?: string | LoadWebLlmOptions,
): Promise<MLCEngineInterface> {
  ensureLifecycleHook();

  if (!isWebGpuSupported()) {
    state = 'error';
    throw new Error('このブラウザはAI機能（WebGPU）に対応していません。');
  }

  const normalized: LoadWebLlmOptions =
    typeof modelOptions === 'string' ? { explicitModelId: modelOptions } : (modelOptions ?? {});

  const modelId =
    normalized.explicitModelId ??
    (await resolveActiveModelId({
      presetId: normalized.presetId,
      scope: normalized.scope,
    }));

  if (enginePromise && loadedModelId === modelId) {
    if (onProgress) {
      progressListeners.add(onProgress);
      void enginePromise.finally(() => {
        progressListeners.delete(onProgress);
      });
    }
    return enginePromise;
  }

  // If a different model was previously loaded, unload it before loading the new one.
  const unloadFirst = enginePromise ? unloadWebLlmEngine() : Promise.resolve();

  if (onProgress) {
    progressListeners.add(onProgress);
  }

  state = 'loading';
  loadedModelId = modelId;
  clearIdleTimer();

  const promise = unloadFirst
    .then(() => {
      const worker = new Worker(new URL('./aiAssist.worker.ts', import.meta.url), {
        type: 'module',
      });
      activeWorker = worker;
      return CreateWebWorkerMLCEngine(worker, modelId, {
        appConfig: webLlmAppConfig,
        initProgressCallback: (report) => {
          for (const listener of progressListeners) {
            listener(report);
          }
        },
      });
    })
    .then(
      (engine) => {
        loadedEngine = engine;
        state = 'ready';
        scheduleIdleUnload();
        notifyCacheChanged();
        return engine;
      },
      (err) => {
        state = 'error';
        enginePromise = null;
        syncWakeLock();
        loadedEngine = null;
        loadedModelId = null;
        activeWorker?.terminate();
        activeWorker = null;
        console.error('WebLLM model load failed:', err);
        throw new Error(LOAD_FAILURE_MESSAGE);
      },
    )
    .finally(() => {
      if (onProgress) {
        progressListeners.delete(onProgress);
      }
    });

  enginePromise = promise;
  syncWakeLock();
  return promise;
}

/**
 * Marks the start of an active inference call so the idle timeout will not
 * unload the engine mid-generation. Always pair with `endWebLlmGeneration()`.
 */
function beginWebLlmGeneration(): void {
  activeGenerations += 1;
  clearIdleTimer();
}

/**
 * Marks the end of an active inference call and restarts the idle unload timer.
 */
function endWebLlmGeneration(): void {
  activeGenerations = Math.max(0, activeGenerations - 1);
  if (activeGenerations === 0) {
    scheduleIdleUnload();
  }
}

/**
 * Requests the active WebLLM engine to abort any in-flight generation.
 */
export function interruptGenerate(): void {
  loadedEngine?.interruptGenerate();
}

/**
 * requestStructuredJson (structuredJson.ts) against the live engine: Qwen's
 * thinking mode off, and the idle-unload timer paused while it runs.
 */
export function requestStructuredJson<T>(
  options: StructuredJsonRequestOptions<T, MLCEngineInterface>,
): Promise<T> {
  const extraBody = getWebLlmExtraBody({ enableThinking: false });
  return requestStructuredJsonWith(
    // MLCEngineInterface's create() is overloaded (streaming / non-streaming);
    // structuredJson.ts only ever makes the non-streaming call.
    options as unknown as StructuredJsonRequestOptions<T>,
    { extraBody, onBegin: beginWebLlmGeneration, onEnd: endWebLlmGeneration },
  );
}

export interface ChatTextOptions {
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  temperature: number;
  maxTokens: number;
  signal?: AbortSignal;
  // The text so far (thinking blocks removed), after every streamed chunk.
  onDelta?: (textSoFar: string) => void;
  // The error message when generation fails or produces nothing.
  failureMessage: string;
  // When an empty reply needs its own message.
  emptyMessage?: string;
}

/**
 * One streamed plain-text reply (Qwen's thinking mode off, the idle-unload
 * timer paused meanwhile), thinking blocks removed and trimmed. An abort —
 * through `signal` or the engine's own interruptGenerate() — throws
 * GenerationAbortedError; a failure or an empty reply throws an Error with
 * `failureMessage` (`emptyMessage` for the latter when given).
 */
export async function generateChatText(engine: MLCEngineInterface, options: ChatTextOptions): Promise<string> {
  const { signal } = options;
  const extraBody = getWebLlmExtraBody({ enableThinking: false });
  let accumulated = '';
  let aborted = false;
  let truncated = false;

  beginWebLlmGeneration();
  try {
    const stream = await engine.chat.completions.create({
      messages: options.messages,
      temperature: options.temperature,
      max_tokens: options.maxTokens,
      stream: true,
      ...(extraBody ? { extra_body: extraBody } : {}),
    });
    for await (const chunk of stream) {
      if (signal?.aborted) {
        aborted = true;
        break;
      }
      const choice = chunk.choices[0];
      const delta = choice?.delta?.content;
      if (delta) {
        accumulated += delta;
        options.onDelta?.(stripThinkingBlocks(accumulated));
      }
      if (choice?.finish_reason === 'abort') aborted = true;
      if (choice?.finish_reason === 'length') truncated = true;
    }
  } catch (err) {
    if (signal?.aborted) throw new GenerationAbortedError();
    if (isContextWindowExceeded(err)) throw new PromptTooLongError();
    throw new Error(options.failureMessage, { cause: err });
  } finally {
    endWebLlmGeneration();
  }

  if (aborted || signal?.aborted) throw new GenerationAbortedError();
  const content = stripThinkingBlocks(accumulated).trim();
  if (!content) throw new Error(options.emptyMessage ?? options.failureMessage);
  return truncated ? withTruncationNote(content) : content;
}

/**
 * The model's real prompt token count for `messages` (chat template
 * included), from a one-token reply's `usage` — for the real-model
 * evaluation's check of promptBudget.ts's estimate.
 */
export async function measurePromptTokens(
  engine: MLCEngineInterface,
  messages: ChatTextOptions['messages'],
): Promise<number> {
  const extraBody = getWebLlmExtraBody({ enableThinking: false });
  beginWebLlmGeneration();
  try {
    const reply = await engine.chat.completions.create({
      messages,
      max_tokens: 1,
      temperature: 0,
      stream: false,
      ...(extraBody ? { extra_body: extraBody } : {}),
    });
    const tokens = reply.usage?.prompt_tokens;
    if (typeof tokens !== 'number') throw new Error('トークン数を取得できませんでした。');
    return tokens;
  } finally {
    endWebLlmGeneration();
  }
}

/**
 * Unloads the live engine (if any) and terminates its worker to free VRAM.
 * Keeps cached model files intact so subsequent loads are fast.
 */
export async function unloadWebLlmEngine(): Promise<void> {
  clearIdleTimer();
  const pending = enginePromise;
  const worker = activeWorker;
  enginePromise = null;
  loadedEngine = null;
  loadedModelId = null;
  activeWorker = null;
  state = 'idle';
  syncWakeLock();

  if (pending) {
    try {
      const engine = await pending;
      await engine.unload();
    } catch {
      /* engine may have failed to load in the first place — ignore */
    }
  }
  worker?.terminate();
}

/**
 * Drops the live engine without asking it to unload — for an engine that
 * may never answer again (WebGPU lost its device while the computer slept:
 * WebLLM disposed it, and a pending request stays pending). Terminating the
 * worker frees its GPU memory; the next load starts a new one.
 */
export function discardWebLlmEngine(): void {
  clearIdleTimer();
  const worker = activeWorker;
  enginePromise = null;
  loadedEngine = null;
  loadedModelId = null;
  activeWorker = null;
  activeGenerations = 0;
  state = 'idle';
  syncWakeLock();
  worker?.terminate();
}

/**
 * Pre-downloads a catalog model into the browser cache via WebLLM. When
 * `unloadAfter` is true (e.g. from the Settings page), unloads the live engine
 * afterward so GPU VRAM is released immediately while keeping the cached files
 * intact.
 */
export async function prefetchWebLlmModel(
  presetId: ModelPresetId,
  onProgress?: (report: InitProgressReport) => void,
  options?: { unloadAfter?: boolean },
): Promise<void> {
  await loadWebLlmEngine(onProgress, { presetId });
  if (options?.unloadAfter) {
    await unloadWebLlmEngine();
  }
  notifyCacheChanged();
}

/**
 * Deletes both `q4f16_1` and `q4f32_1` cache entries for a single catalog preset.
 */
export async function clearPresetModelCache(presetId: ModelPresetId): Promise<void> {
  const ids = getCatalogPresetModelIds(presetId);
  if (loadedModelId && ids.includes(loadedModelId)) {
    await unloadWebLlmEngine();
  }
  for (const id of ids) {
    try {
      await deleteModelAllInfoInCache(id, webLlmAppConfig);
    } catch {
      /* ignore missing cache entries */
    }
  }
  notifyCacheChanged();
}

/**
 * Unloads any live engine and deletes cached entries for all catalog presets.
 */
export async function clearAllCatalogModelCaches(): Promise<void> {
  await unloadWebLlmEngine();
  for (const id of getAllCatalogModelIds()) {
    try {
      await deleteModelAllInfoInCache(id, webLlmAppConfig);
    } catch {
      /* ignore missing cache entries */
    }
  }
  notifyCacheChanged();
}
