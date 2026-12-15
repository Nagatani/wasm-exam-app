// Dependency-free WebLLM model catalog, per-scope selection, and localStorage
// persistence. Deliberately imports nothing from @mlc-ai/web-llm so it can be
// unit-tested in plain Node and safely referenced without affecting bundle
// splitting.

export type ModelPresetId =
  | 'qwen3.5-2b'
  | 'qwen3.5-4b'
  | 'qwen3.5-9b'
  | 'qwen3-4b'
  | 'qwen3-8b'
  | 'qwen2.5-coder-1.5b'
  | 'qwen2.5-coder-3b'
  | 'qwen2.5-coder-7b'
  | 'ministral-3-3b'
  | 'gemma-4-e2b'
  | 'phi-4-mini';

export type ModelScope = 'default' | 'assist' | 'hint';

export type ModelCategory = 'recommended' | 'alternative';

export interface ModelCatalogEntry {
  readonly id: ModelPresetId;
  readonly label: string;
  readonly shortLabel: string;
  readonly family: string;
  readonly category: ModelCategory;
  readonly badge?: string;
  readonly description: string;
  readonly approxSizeLabel: string;
  readonly approxSizeBytes: number;
  readonly f16ModelId: string;
  readonly f32ModelId: string;
  /**
   * True for hybrid thinking/reasoning models (e.g. Qwen3, Qwen3.5) that emit
   * `<think>...</think>` blocks unless `extra_body.enable_thinking = false` is
   * passed to WebLLM.
   */
  readonly supportsThinking: boolean;
}

const GIB = 1024 * 1024 * 1024;

export const MODEL_CATALOG: readonly ModelCatalogEntry[] = [
  {
    id: 'qwen3.5-2b',
    label: 'Qwen3.5 2B（軽量）',
    shortLabel: 'Qwen3.5 2B (2.2GB)',
    family: 'Qwen3.5',
    category: 'recommended',
    badge: '省容量・推奨',
    description: '省容量で日本語・コード性能が高い（生徒PC・軽快動作向け）',
    approxSizeLabel: '約2.2GB',
    approxSizeBytes: Math.round(2.2 * GIB),
    f16ModelId: 'Qwen3.5-2B-q4f16_1-MLC',
    f32ModelId: 'Qwen3.5-2B-q4f32_1-MLC',
    supportsThinking: true,
  },
  {
    id: 'qwen3.5-4b',
    label: 'Qwen3.5 4B（標準）',
    shortLabel: 'Qwen3.5 4B (3.9GB)',
    family: 'Qwen3.5',
    category: 'recommended',
    badge: '作問推奨',
    description: '日本語の問題文作成とコード生成のバランスが最良（作問の既定）',
    approxSizeLabel: '約3.9GB',
    approxSizeBytes: Math.round(3.9 * GIB),
    f16ModelId: 'Qwen3.5-4B-q4f16_1-MLC',
    f32ModelId: 'Qwen3.5-4B-q4f32_1-MLC',
    supportsThinking: true,
  },
  {
    id: 'qwen3.5-9b',
    label: 'Qwen3.5 9B（最高精度）',
    shortLabel: 'Qwen3.5 9B (6.4GB)',
    family: 'Qwen3.5',
    category: 'recommended',
    badge: '最高精度',
    description: '複雑な作問・問題文レビュー向け（大容量VRAM搭載の講師PC向け）',
    approxSizeLabel: '約6.4GB',
    approxSizeBytes: Math.round(6.4 * GIB),
    f16ModelId: 'Qwen3.5-9B-q4f16_1-MLC',
    f32ModelId: 'Qwen3.5-9B-q4f32_1-MLC',
    supportsThinking: true,
  },
  {
    id: 'qwen3-4b',
    label: 'Qwen3 4B（省容量・標準）',
    shortLabel: 'Qwen3 4B (3.4GB)',
    family: 'Qwen3',
    category: 'alternative',
    description: 'Qwen3.5 4Bより約0.5GB軽く、日本語・コードともに高品質',
    approxSizeLabel: '約3.4GB',
    approxSizeBytes: Math.round(3.4 * GIB),
    f16ModelId: 'Qwen3-4B-q4f16_1-MLC',
    f32ModelId: 'Qwen3-4B-q4f32_1-MLC',
    supportsThinking: true,
  },
  {
    id: 'qwen3-8b',
    label: 'Qwen3 8B（高精度）',
    shortLabel: 'Qwen3 8B (5.7GB)',
    family: 'Qwen3',
    category: 'alternative',
    description: '9Bより少し軽めで高精度な日本語・プログラミング推論',
    approxSizeLabel: '約5.7GB',
    approxSizeBytes: Math.round(5.7 * GIB),
    f16ModelId: 'Qwen3-8B-q4f16_1-MLC',
    f32ModelId: 'Qwen3-8B-q4f32_1-MLC',
    supportsThinking: true,
  },
  {
    id: 'qwen2.5-coder-1.5b',
    label: 'Qwen2.5-Coder 1.5B（超軽量）',
    shortLabel: 'Qwen2.5-Coder 1.5B (1.6GB)',
    family: 'Qwen2.5-Coder',
    category: 'alternative',
    badge: '最小容量',
    description: '最小サイズ・高速動作（空き容量やVRAMが特に限られる端末向け）',
    approxSizeLabel: '約1.6GB',
    approxSizeBytes: Math.round(1.6 * GIB),
    f16ModelId: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
    f32ModelId: 'Qwen2.5-Coder-1.5B-Instruct-q4f32_1-MLC',
    supportsThinking: false,
  },
  {
    id: 'qwen2.5-coder-3b',
    label: 'Qwen2.5-Coder 3B（コード特化）',
    shortLabel: 'Qwen2.5-Coder 3B (2.5GB)',
    family: 'Qwen2.5-Coder',
    category: 'alternative',
    description: 'コード生成やスターター生成が軽快・安定（旧標準モデル）',
    approxSizeLabel: '約2.5GB',
    approxSizeBytes: Math.round(2.5 * GIB),
    f16ModelId: 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC',
    f32ModelId: 'Qwen2.5-Coder-3B-Instruct-q4f32_1-MLC',
    supportsThinking: false,
  },
  {
    id: 'qwen2.5-coder-7b',
    label: 'Qwen2.5-Coder 7B（コード特化・大）',
    shortLabel: 'Qwen2.5-Coder 7B (5.1GB)',
    family: 'Qwen2.5-Coder',
    category: 'alternative',
    description: '純粋なコード生成・解答例修正に強い（旧高精度モデル）',
    approxSizeLabel: '約5.1GB',
    approxSizeBytes: Math.round(5.1 * GIB),
    f16ModelId: 'Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC',
    f32ModelId: 'Qwen2.5-Coder-7B-Instruct-q4f32_1-MLC',
    supportsThinking: false,
  },
  {
    id: 'ministral-3-3b',
    label: 'Ministral 3 3B（Mistral系）',
    shortLabel: 'Ministral 3 3B (2.9GB)',
    family: 'Ministral 3',
    category: 'alternative',
    description: 'Qwen系以外の軽量3Bモデル。別視点の作問・比較検証向け',
    approxSizeLabel: '約2.9GB',
    approxSizeBytes: Math.round(2.9 * GIB),
    f16ModelId: 'Ministral-3-3B-Instruct-2512-BF16-q4f16_1-MLC',
    f32ModelId: 'Ministral-3-3B-Instruct-2512-BF16-q4f32_1-MLC',
    supportsThinking: false,
  },
  {
    id: 'gemma-4-e2b',
    label: 'Gemma 4 E2B（Google系）',
    shortLabel: 'Gemma 4 E2B (3.4GB)',
    family: 'Gemma 4',
    category: 'alternative',
    description:
      '多言語に強いGoogleの軽量モデル。下書き生成では入出力の処理が抜けやすく（実測）、作問には Qwen3.5 4B のほうが向く',
    approxSizeLabel: '約3.4GB',
    approxSizeBytes: Math.round(3.4 * GIB),
    f16ModelId: 'gemma-4-E2B-it-q4f16_1-MLC',
    f32ModelId: 'gemma-4-E2B-it-q4f32_1-MLC',
    // Gemma 4 thinks only when asked to; WebLLM's enable_thinking switch
    // inserts Qwen-style <think> tokens, which Gemma doesn't use.
    supportsThinking: false,
  },
  {
    id: 'phi-4-mini',
    label: 'Phi-4 Mini 3.8B（論理・推論）',
    shortLabel: 'Phi-4 Mini 3.8B (3.4GB)',
    family: 'Phi-4',
    category: 'alternative',
    description: 'アルゴリズム・数学的論理・エッジケース発想の比較向け',
    approxSizeLabel: '約3.4GB',
    approxSizeBytes: Math.round(3.4 * GIB),
    f16ModelId: 'Phi-4-mini-instruct-q4f16_1-MLC',
    f32ModelId: 'Phi-4-mini-instruct-q4f32_1-MLC',
    supportsThinking: false,
  },
] as const;

export const DEFAULT_MODEL_PRESET_ID: ModelPresetId = 'qwen3.5-4b';

export const DEFAULT_MODEL_PRESET_BY_SCOPE: Readonly<Record<ModelScope, ModelPresetId>> = {
  default: 'qwen3.5-4b',
  assist: 'qwen3.5-4b',
  hint: 'qwen3.5-2b',
};

/** Legacy shared localStorage key (previously stored `'light' | 'standard' | 'high'`). */
export const MODEL_TIER_STORAGE_KEY = 'wasm-exam-webllm-model-tier';

export const MODEL_PRESET_STORAGE_KEYS: Readonly<Record<ModelScope, string>> = {
  default: 'wasm-exam-webllm-model-preset',
  assist: 'wasm-exam-webllm-model-assist',
  hint: 'wasm-exam-webllm-model-hint',
};

const MODEL_PRESET_CHANGE_EVENT = 'wasm-exam-webllm-model-preset-changed';

const LEGACY_TIER_TO_PRESET: Readonly<Record<string, ModelPresetId>> = {
  light: 'qwen2.5-coder-1.5b',
  standard: 'qwen2.5-coder-3b',
  high: 'qwen2.5-coder-7b',
};

const MODEL_CATALOG_BY_ID: ReadonlyMap<string, ModelCatalogEntry> = new Map(
  MODEL_CATALOG.map((entry) => [entry.id, entry]),
);

export function isModelPresetId(value: unknown): value is ModelPresetId {
  return typeof value === 'string' && MODEL_CATALOG_BY_ID.has(value);
}

export function getModelCatalogEntry(id: ModelPresetId): ModelCatalogEntry {
  return MODEL_CATALOG_BY_ID.get(id) ?? MODEL_CATALOG[1];
}

export function findCatalogEntryByWebLlmModelId(modelId: string): ModelCatalogEntry | undefined {
  return MODEL_CATALOG.find(
    (entry) => entry.f16ModelId === modelId || entry.f32ModelId === modelId,
  );
}

export function isThinkingModelId(modelId: string): boolean {
  const entry = findCatalogEntryByWebLlmModelId(modelId);
  if (entry) return entry.supportsThinking;
  // Fallback heuristic for any custom/non-catalog Qwen3/Qwen3.5/DeepSeek-R1 IDs.
  return /(?:^|\/)(?:Qwen3(?:\.5)?-|DeepSeek-R1-)/i.test(modelId);
}

/**
 * Resolves the concrete WebLLM model ID for a catalog preset. Automatically
 * falls back to the `q4f32_1` variant when the GPU adapter does not support
 * `shader-f16`.
 */
export function resolveModelIdForPreset(
  presetId: ModelPresetId,
  supportsShaderF16: boolean,
): string {
  const entry = getModelCatalogEntry(presetId);
  return supportsShaderF16 ? entry.f16ModelId : entry.f32ModelId;
}

export function getCatalogPresetModelIds(presetId: ModelPresetId): readonly [string, string] {
  const entry = getModelCatalogEntry(presetId);
  return [entry.f16ModelId, entry.f32ModelId];
}

export function getAllCatalogModelIds(): string[] {
  return MODEL_CATALOG.flatMap((entry) => [entry.f16ModelId, entry.f32ModelId]);
}

function readStoredPresetId(raw: string | null): ModelPresetId | null {
  if (!raw) return null;
  if (isModelPresetId(raw)) return raw;
  return LEGACY_TIER_TO_PRESET[raw] ?? null;
}

/**
 * Returns the selected model preset ID for the given feature scope (`'assist'`
 * for teacher authoring/analysis, `'hint'` for student hints/reviews, or
 * `'default'`). Falls back to the legacy shared tier key if present so
 * existing users keep their cached model until they explicitly switch.
 */
export function getSelectedModelPresetId(scope: ModelScope = 'default'): ModelPresetId {
  const fallback = DEFAULT_MODEL_PRESET_BY_SCOPE[scope];
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const scoped = readStoredPresetId(localStorage.getItem(MODEL_PRESET_STORAGE_KEYS[scope]));
    if (scoped) return scoped;
    if (scope !== 'default') {
      const shared = readStoredPresetId(localStorage.getItem(MODEL_PRESET_STORAGE_KEYS.default));
      if (shared) return shared;
    }
    const legacy = readStoredPresetId(localStorage.getItem(MODEL_TIER_STORAGE_KEY));
    if (legacy) return legacy;
    return fallback;
  } catch {
    return fallback;
  }
}

export function setSelectedModelPresetId(
  presetId: ModelPresetId,
  scope: ModelScope = 'default',
): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(MODEL_PRESET_STORAGE_KEYS[scope], presetId);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(MODEL_PRESET_CHANGE_EVENT));
  }
}

export function onModelPresetChanged(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(MODEL_PRESET_CHANGE_EVENT, handler);
  return () => window.removeEventListener(MODEL_PRESET_CHANGE_EVENT, handler);
}

// Students get Qwen3.5 2B by default so a classroom PC can run it, but
// measured with real models 2B's hints are often simply wrong or loop on one
// phrase, where 4B's mostly aren't. When this device looks able to run 4B,
// the student's AI settings suggest switching. Pure, for unit tests.
export const HINT_UPGRADE_PRESET_ID: ModelPresetId = 'qwen3.5-4b';
const HINT_UPGRADE_FROM: ModelPresetId = 'qwen3.5-2b';
// RAM (navigator.deviceMemory, rounded down by the browser): an integrated
// GPU shares it, and 4B's weights alone are ~3GB.
export const HINT_UPGRADE_MIN_DEVICE_MEMORY_GB = 8;
// Room for the download and the browser's other caches.
const HINT_UPGRADE_STORAGE_FACTOR = 1.5;

export interface HintUpgradeDevice {
  supportsShaderF16: boolean;
  deviceMemoryGb: number | null;
  storageAvailableBytes: number | null;
  upgradeCached: boolean;
}

export function suggestHintModelUpgrade(selected: ModelPresetId, device: HintUpgradeDevice): ModelPresetId | null {
  if (selected !== HINT_UPGRADE_FROM) return null;
  // Without f16 the f32 build needs about twice the memory.
  if (!device.supportsShaderF16) return null;
  // Unknown memory (browsers other than Chromium's) isn't evidence.
  if (device.deviceMemoryGb === null || device.deviceMemoryGb < HINT_UPGRADE_MIN_DEVICE_MEMORY_GB) return null;
  if (!device.upgradeCached) {
    const needed = getModelCatalogEntry(HINT_UPGRADE_PRESET_ID).approxSizeBytes * HINT_UPGRADE_STORAGE_FACTOR;
    if (device.storageAvailableBytes === null || device.storageAvailableBytes < needed) return null;
  }
  return HINT_UPGRADE_PRESET_ID;
}

export function formatByteSize(bytes: number): string {
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? `約${(mb / 1024).toFixed(1)}GB` : `約${Math.round(mb)}MB`;
}

export interface WebLlmMirrorEnv {
  readonly VITE_WEBLLM_MODEL_BASE_URL?: string;
  readonly VITE_WEBLLM_WASM_BASE_URL?: string;
}

export interface WebLlmMirrorBases {
  readonly modelBaseUrl: string | null;
  readonly wasmBaseUrl: string | null;
}

export interface WebLlmModelRecordLike {
  readonly model: string;
  readonly model_id: string;
  readonly model_lib: string;
}

function normalizeMirrorBaseUrl(configured: string | undefined | null): string | null {
  const url = (configured ?? '').trim();
  if (!url) return null;
  return `${url.replace(/\/+$/, '')}/`;
}

function extractUrlBasename(url: string): string {
  const withoutQuery = url.split(/[?#]/, 1)[0] ?? '';
  const trimmed = withoutQuery.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

/**
 * Resolves optional build-time campus/self-hosted mirror base URLs for WebLLM
 * model weights (`VITE_WEBLLM_MODEL_BASE_URL`) and compiled `.wasm` model
 * libraries (`VITE_WEBLLM_WASM_BASE_URL`). Normalizes non-empty values to end
 * with a single trailing slash. Safe to call in both Vite and plain Node tests.
 */
export function resolveWebLlmMirrorBases(env?: WebLlmMirrorEnv): WebLlmMirrorBases {
  const rawModel = env
    ? env.VITE_WEBLLM_MODEL_BASE_URL
    : import.meta.env
      ? import.meta.env.VITE_WEBLLM_MODEL_BASE_URL
      : undefined;
  const rawWasm = env
    ? env.VITE_WEBLLM_WASM_BASE_URL
    : import.meta.env
      ? import.meta.env.VITE_WEBLLM_WASM_BASE_URL
      : undefined;
  return {
    modelBaseUrl: normalizeMirrorBaseUrl(rawModel),
    wasmBaseUrl: normalizeMirrorBaseUrl(rawWasm),
  };
}

/**
 * Rewrites a WebLLM `ModelRecord`-shaped object to point at configured campus
 * mirror base URLs. Returns `record` unchanged when neither mirror base URL is
 * configured (keeping WebLLM's default Hugging Face / GitHub raw URLs).
 */
export function rewriteWebLlmModelRecord<T extends WebLlmModelRecordLike>(
  record: T,
  bases: WebLlmMirrorBases,
): T {
  const modelBase = normalizeMirrorBaseUrl(bases.modelBaseUrl);
  const wasmBase = normalizeMirrorBaseUrl(bases.wasmBaseUrl);
  if (!modelBase && !wasmBase) {
    return record;
  }

  const cleanModelId = record.model_id.replace(/^\/+|\/+$/g, '');
  const nextModel = modelBase ? `${modelBase}${cleanModelId}/` : record.model;

  let nextModelLib = record.model_lib;
  if (wasmBase) {
    const basename = extractUrlBasename(record.model_lib);
    if (basename) {
      nextModelLib = `${wasmBase}${basename}`;
    }
  }

  return {
    ...record,
    model: nextModel,
    model_lib: nextModelLib,
  };
}

/**
 * Strips `<think>...</think>` blocks emitted by reasoning/thinking models.
 * Also handles an unclosed leading `<think>...` block during streaming so raw
 * internal chain-of-thought is never surfaced directly to the user.
 */
export function stripThinkingBlocks(text: string): string {
  const withoutClosed = text.replace(/<think>[\s\S]*?<\/think>\s*/gi, '');
  const unclosedIdx = withoutClosed.search(/<think>/i);
  if (unclosedIdx >= 0) {
    return withoutClosed.slice(0, unclosedIdx).trimStart();
  }
  return withoutClosed.trimStart();
}
