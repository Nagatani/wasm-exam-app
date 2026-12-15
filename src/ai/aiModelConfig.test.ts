import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  suggestHintModelUpgrade,
  type HintUpgradeDevice,
  DEFAULT_MODEL_PRESET_BY_SCOPE,
  DEFAULT_MODEL_PRESET_ID,
  findCatalogEntryByWebLlmModelId,
  formatByteSize,
  getAllCatalogModelIds,
  getCatalogPresetModelIds,
  getModelCatalogEntry,
  getSelectedModelPresetId,
  isModelPresetId,
  isThinkingModelId,
  MODEL_CATALOG,
  MODEL_PRESET_STORAGE_KEYS,
  MODEL_TIER_STORAGE_KEY,
  resolveModelIdForPreset,
  resolveWebLlmMirrorBases,
  rewriteWebLlmModelRecord,
  setSelectedModelPresetId,
  stripThinkingBlocks,
  type ModelPresetId,
} from './aiModelConfig.ts';

describe('aiModelConfig catalog', () => {
  it('defines recommended Qwen3.5 presets and alternative models', () => {
    assert.equal(DEFAULT_MODEL_PRESET_ID, 'qwen3.5-4b');
    assert.equal(DEFAULT_MODEL_PRESET_BY_SCOPE.assist, 'qwen3.5-4b');
    assert.equal(DEFAULT_MODEL_PRESET_BY_SCOPE.hint, 'qwen3.5-2b');

    const recommendedIds = MODEL_CATALOG.filter((m) => m.category === 'recommended').map(
      (m) => m.id,
    );
    assert.deepEqual(recommendedIds, ['qwen3.5-2b', 'qwen3.5-4b', 'qwen3.5-9b']);

    assert.equal(getModelCatalogEntry('qwen3.5-2b').f16ModelId, 'Qwen3.5-2B-q4f16_1-MLC');
    assert.equal(getModelCatalogEntry('qwen3.5-4b').f16ModelId, 'Qwen3.5-4B-q4f16_1-MLC');
    assert.equal(getModelCatalogEntry('qwen3.5-9b').f16ModelId, 'Qwen3.5-9B-q4f16_1-MLC');
    assert.equal(getModelCatalogEntry('ministral-3-3b').f16ModelId, 'Ministral-3-3B-Instruct-2512-BF16-q4f16_1-MLC');
    assert.equal(getModelCatalogEntry('phi-4-mini').f16ModelId, 'Phi-4-mini-instruct-q4f16_1-MLC');
  });

  it('resolves q4f16_1 when shader-f16 is supported and falls back to q4f32_1 otherwise', () => {
    const sampleIds: ModelPresetId[] = ['qwen3.5-4b', 'qwen3-8b', 'qwen2.5-coder-3b', 'phi-4-mini'];
    for (const id of sampleIds) {
      const entry = getModelCatalogEntry(id);
      assert.equal(resolveModelIdForPreset(id, true), entry.f16ModelId);
      assert.equal(resolveModelIdForPreset(id, false), entry.f32ModelId);
      assert.deepEqual(getCatalogPresetModelIds(id), [entry.f16ModelId, entry.f32ModelId]);
    }
  });

  it('lists unique f16 and f32 model IDs for every catalog entry', () => {
    const allIds = getAllCatalogModelIds();
    assert.equal(allIds.length, MODEL_CATALOG.length * 2);
    assert.equal(new Set(allIds).size, MODEL_CATALOG.length * 2);
    assert.ok(allIds.includes('Qwen3.5-4B-q4f16_1-MLC'));
    assert.ok(allIds.includes('Qwen3.5-4B-q4f32_1-MLC'));
    assert.ok(allIds.includes('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC'));
  });

  it('every catalog model is one of the installed WebLLM version’s prebuilt models', async () => {
    // A dynamic import: only this test needs web-llm (it loads in Node; it
    // just isn't run there otherwise).
    const { prebuiltAppConfig } = await import('@mlc-ai/web-llm');
    const prebuilt = new Set(prebuiltAppConfig.model_list.map((m) => m.model_id));
    for (const id of getAllCatalogModelIds()) assert.ok(prebuilt.has(id), id);
  });

  it('every catalog model has at least the context window the prompts are cut to', async () => {
    const { prebuiltAppConfig } = await import('@mlc-ai/web-llm');
    const { CONTEXT_WINDOW_TOKENS } = await import('./promptBudget.ts');
    for (const id of getAllCatalogModelIds()) {
      const record = prebuiltAppConfig.model_list.find((m) => m.model_id === id);
      const window = record?.overrides?.context_window_size;
      assert.ok(typeof window === 'number' && window >= CONTEXT_WINDOW_TOKENS, `${id}: ${window}`);
    }
  });

  it('Gemma 4 E2B is an alternative without the Qwen thinking switch', () => {
    const entry = getModelCatalogEntry('gemma-4-e2b');
    assert.equal(entry.category, 'alternative');
    assert.equal(entry.f16ModelId, 'gemma-4-E2B-it-q4f16_1-MLC');
    assert.equal(entry.supportsThinking, false);
    assert.equal(isThinkingModelId(entry.f16ModelId), false);
  });

  it('validates ModelPresetId values and looks up catalog entries by WebLLM model ID', () => {
    assert.equal(isModelPresetId('qwen3.5-4b'), true);
    assert.equal(isModelPresetId('qwen2.5-coder-3b'), true);
    assert.equal(isModelPresetId('ministral-3-3b'), true);
    assert.equal(isModelPresetId('unknown-model'), false);
    assert.equal(isModelPresetId(null), false);
    assert.equal(isModelPresetId(123), false);

    assert.equal(findCatalogEntryByWebLlmModelId('Qwen3.5-9B-q4f32_1-MLC')?.id, 'qwen3.5-9b');
    assert.equal(findCatalogEntryByWebLlmModelId('non-existent'), undefined);
  });

  it('detects thinking-capable models and strips <think> blocks safely', () => {
    assert.equal(isThinkingModelId('Qwen3.5-4B-q4f16_1-MLC'), true);
    assert.equal(isThinkingModelId('Qwen3-8B-q4f32_1-MLC'), true);
    assert.equal(isThinkingModelId('DeepSeek-R1-Distill-Qwen-7B-q4f16_1-MLC'), true);
    assert.equal(isThinkingModelId('Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC'), false);
    assert.equal(isThinkingModelId('Phi-4-mini-instruct-q4f16_1-MLC'), false);

    assert.equal(
      stripThinkingBlocks('<think>\ninternal reasoning\n</think>\n{"ok":true}'),
      '{"ok":true}',
    );
    assert.equal(stripThinkingBlocks('<think>still thinking...'), '');
    assert.equal(stripThinkingBlocks('通常の出力です。'), '通常の出力です。');
  });

  it('formats byte sizes in MB and GB', () => {
    assert.equal(formatByteSize(512 * 1024 * 1024), '約512MB');
    assert.equal(formatByteSize(2.5 * 1024 * 1024 * 1024), '約2.5GB');
  });
});

describe('aiModelConfig localStorage persistence and per-scope overrides', () => {
  it('supports independent assist/hint scopes and migrates legacy tier values', () => {
    const originalStorage = globalThis.localStorage;
    try {
      Object.defineProperty(globalThis, 'localStorage', {
        value: undefined,
        configurable: true,
        writable: true,
      });
      assert.equal(getSelectedModelPresetId('assist'), 'qwen3.5-4b');
      assert.equal(getSelectedModelPresetId('hint'), 'qwen3.5-2b');

      const backing = new Map<string, string>();
      const mockStorage = {
        getItem: (k: string) => backing.get(k) ?? null,
        setItem: (k: string, v: string) => {
          backing.set(k, v);
        },
      };
      Object.defineProperty(globalThis, 'localStorage', {
        value: mockStorage,
        configurable: true,
        writable: true,
      });

      // Fresh browser gets scope-specific defaults
      assert.equal(getSelectedModelPresetId('assist'), 'qwen3.5-4b');
      assert.equal(getSelectedModelPresetId('hint'), 'qwen3.5-2b');

      // Legacy tier stored in old key is preserved as fallback until explicitly overridden
      backing.set(MODEL_TIER_STORAGE_KEY, 'high');
      assert.equal(getSelectedModelPresetId('assist'), 'qwen2.5-coder-7b');
      assert.equal(getSelectedModelPresetId('hint'), 'qwen2.5-coder-7b');

      // Explicit per-scope selection overrides legacy value independently
      setSelectedModelPresetId('qwen3.5-9b', 'assist');
      setSelectedModelPresetId('qwen3.5-2b', 'hint');
      assert.equal(backing.get(MODEL_PRESET_STORAGE_KEYS.assist), 'qwen3.5-9b');
      assert.equal(backing.get(MODEL_PRESET_STORAGE_KEYS.hint), 'qwen3.5-2b');
      assert.equal(getSelectedModelPresetId('assist'), 'qwen3.5-9b');
      assert.equal(getSelectedModelPresetId('hint'), 'qwen3.5-2b');

      // Invalid scoped value falls back gracefully
      backing.set(MODEL_PRESET_STORAGE_KEYS.assist, 'invalid-id');
      assert.equal(getSelectedModelPresetId('assist'), 'qwen2.5-coder-7b');
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        value: originalStorage,
        configurable: true,
        writable: true,
      });
    }
  });
});

describe('aiModelConfig campus mirror helpers', () => {
  const sampleRecord = {
    model: 'https://huggingface.co/mlc-ai/Qwen3.5-4B-q4f16_1-MLC',
    model_id: 'Qwen3.5-4B-q4f16_1-MLC',
    model_lib:
      'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_85/Qwen3.5-4B-q4f16_1_cs1k-webgpu.wasm',
    vram_required_MB: 3867.82,
    low_resource_required: false,
    required_features: ['shader-f16'],
  };

  it('returns null bases when env is omitted in plain Node or values are blank', () => {
    assert.deepEqual(resolveWebLlmMirrorBases(), {
      modelBaseUrl: null,
      wasmBaseUrl: null,
    });
    assert.deepEqual(
      resolveWebLlmMirrorBases({
        VITE_WEBLLM_MODEL_BASE_URL: '   ',
        VITE_WEBLLM_WASM_BASE_URL: '',
      }),
      {
        modelBaseUrl: null,
        wasmBaseUrl: null,
      },
    );
  });

  it('normalizes trailing slashes on configured mirror base URLs', () => {
    assert.deepEqual(
      resolveWebLlmMirrorBases({
        VITE_WEBLLM_MODEL_BASE_URL: 'https://mirror.example.ac.jp/webllm/models',
        VITE_WEBLLM_WASM_BASE_URL: 'https://mirror.example.ac.jp/webllm/wasm///',
      }),
      {
        modelBaseUrl: 'https://mirror.example.ac.jp/webllm/models/',
        wasmBaseUrl: 'https://mirror.example.ac.jp/webllm/wasm/',
      },
    );
    assert.deepEqual(
      resolveWebLlmMirrorBases({
        VITE_WEBLLM_MODEL_BASE_URL: ' /webllm/models/ ',
        VITE_WEBLLM_WASM_BASE_URL: '/webllm/wasm',
      }),
      {
        modelBaseUrl: '/webllm/models/',
        wasmBaseUrl: '/webllm/wasm/',
      },
    );
  });

  it('returns the original record unchanged when neither mirror base URL is set', () => {
    const result = rewriteWebLlmModelRecord(sampleRecord, {
      modelBaseUrl: null,
      wasmBaseUrl: null,
    });
    assert.equal(result, sampleRecord);
  });

  it('rewrites only model URL when only modelBaseUrl is configured', () => {
    const result = rewriteWebLlmModelRecord(sampleRecord, {
      modelBaseUrl: 'https://mirror.example.ac.jp/webllm/models',
      wasmBaseUrl: null,
    });
    assert.equal(
      result.model,
      'https://mirror.example.ac.jp/webllm/models/Qwen3.5-4B-q4f16_1-MLC/',
    );
    assert.equal(result.model_lib, sampleRecord.model_lib);
    assert.equal(result.model_id, sampleRecord.model_id);
    assert.equal(result.vram_required_MB, sampleRecord.vram_required_MB);
    assert.deepEqual(result.required_features, sampleRecord.required_features);
  });

  it('rewrites only model_lib URL when only wasmBaseUrl is configured', () => {
    const result = rewriteWebLlmModelRecord(sampleRecord, {
      modelBaseUrl: null,
      wasmBaseUrl: '/webllm/wasm/',
    });
    assert.equal(result.model, sampleRecord.model);
    assert.equal(result.model_lib, '/webllm/wasm/Qwen3.5-4B-q4f16_1_cs1k-webgpu.wasm');
    assert.equal(result.vram_required_MB, sampleRecord.vram_required_MB);
  });

  it('rewrites both model and model_lib and strips query/hash from model_lib basename', () => {
    const recordWithQuery = {
      ...sampleRecord,
      model_lib: `${sampleRecord.model_lib}?raw=1#v1`,
    };
    const bases = resolveWebLlmMirrorBases({
      VITE_WEBLLM_MODEL_BASE_URL: 'https://mirror.example.ac.jp/models/',
      VITE_WEBLLM_WASM_BASE_URL: 'https://mirror.example.ac.jp/wasm',
    });
    const result = rewriteWebLlmModelRecord(recordWithQuery, bases);
    assert.equal(
      result.model,
      'https://mirror.example.ac.jp/models/Qwen3.5-4B-q4f16_1-MLC/',
    );
    assert.equal(
      result.model_lib,
      'https://mirror.example.ac.jp/wasm/Qwen3.5-4B-q4f16_1_cs1k-webgpu.wasm',
    );
    assert.equal(result.low_resource_required, false);
  });
});

describe('suggestHintModelUpgrade', () => {
  const GIB = 1024 ** 3;
  const capable: HintUpgradeDevice = {
    supportsShaderF16: true,
    deviceMemoryGb: 8,
    storageAvailableBytes: 20 * GIB,
    upgradeCached: false,
  };

  it('suggests 4B to a student on 2B when the device looks able to run it', () => {
    assert.equal(suggestHintModelUpgrade('qwen3.5-2b', capable), 'qwen3.5-4b');
    assert.equal(DEFAULT_MODEL_PRESET_BY_SCOPE.hint, 'qwen3.5-2b');
  });

  it('only from 2B (a student who chose another model is left alone)', () => {
    for (const id of ['qwen3.5-4b', 'qwen3.5-9b', 'qwen3-4b'] as const) {
      assert.equal(suggestHintModelUpgrade(id, capable), null, id);
    }
  });

  it('not without shader-f16, with under 8GB or unknown memory, or without room for the download', () => {
    assert.equal(suggestHintModelUpgrade('qwen3.5-2b', { ...capable, supportsShaderF16: false }), null);
    assert.equal(suggestHintModelUpgrade('qwen3.5-2b', { ...capable, deviceMemoryGb: 4 }), null);
    assert.equal(suggestHintModelUpgrade('qwen3.5-2b', { ...capable, deviceMemoryGb: null }), null);
    assert.equal(suggestHintModelUpgrade('qwen3.5-2b', { ...capable, storageAvailableBytes: 5 * GIB }), null);
    assert.equal(suggestHintModelUpgrade('qwen3.5-2b', { ...capable, storageAvailableBytes: null }), null);
  });

  it('room doesn’t matter when 4B is already downloaded', () => {
    assert.equal(
      suggestHintModelUpgrade('qwen3.5-2b', { ...capable, storageAvailableBytes: 0, upgradeCached: true }),
      'qwen3.5-4b',
    );
  });
});
