import { useEffect, useState } from 'react';
import { Link } from '../lib/router';
import { isAiAssistEnabled, onAiAssistSettingsChanged } from '../ai/aiAssistSettings';
import { isAiHintEnabled, onAiHintSettingsChanged } from '../ai/aiHintSettings';
import {
  DEFAULT_MODEL_PRESET_BY_SCOPE,
  getModelCatalogEntry,
  getSelectedModelPresetId,
  MODEL_CATALOG,
  onModelPresetChanged,
  type ModelScope,
} from '../ai/aiModelConfig';

// The dashboards' AI機能 card. Before opt-in: whether WebGPU works
// here, the chosen model, what the features do and what they need, and the
// way to /settings/ai; once opted in, only that and the link. Deliberately imports nothing from ../ai/webllmEngine
// (and so nothing from @mlc-ai/web-llm): the dashboards are in every
// session's first load, and the settings page does the full diagnostics.

type Audience = 'TEACHER' | 'STUDENT';

type WebGpuState = 'checking' | 'available' | 'no-adapter' | 'unsupported';

interface NavigatorWithGpu {
  gpu?: { requestAdapter?: () => Promise<unknown> };
}

function useWebGpuState(): WebGpuState {
  const [state, setState] = useState<WebGpuState>(() =>
    typeof navigator !== 'undefined' && 'gpu' in navigator ? 'checking' : 'unsupported',
  );
  useEffect(() => {
    if (state !== 'checking') return;
    let cancelled = false;
    const gpu = (navigator as NavigatorWithGpu).gpu;
    const request = gpu?.requestAdapter ? gpu.requestAdapter() : Promise.resolve(null);
    request
      .then((adapter) => {
        if (!cancelled) setState(adapter ? 'available' : 'no-adapter');
      })
      .catch(() => {
        if (!cancelled) setState('no-adapter');
      });
    return () => {
      cancelled = true;
    };
  }, [state]);
  return state;
}

const AUDIENCE: Record<
  Audience,
  {
    scope: ModelScope;
    featureName: string;
    isEnabled: () => boolean;
    onChanged: (handler: () => void) => () => void;
    abilities: string[];
    note: string;
  }
> = {
  TEACHER: {
    scope: 'assist',
    featureName: 'AI作問サポート',
    isEnabled: isAiAssistEnabled,
    onChanged: onAiAssistSettingsChanged,
    abilities: [
      '学習のねらいや要望から、問題文・解答例・スターターコード・テストケースの下書きを作る',
      '既存の問題の類題を作る、境界値などのテスト入力を追加する',
      '問題文のあいまいな点を指摘する、解答例からスターターコードを作る',
      '成績画面で、誤答の傾向を匿名化したうえで要約する',
    ],
    note: '期待出力はAIが書くのではなく、解答例を実際に実行して求めます。生成結果は必ず確認してから保存してください。',
  },
  STUDENT: {
    scope: 'hint',
    featureName: 'AIヒント',
    isEnabled: isAiHintEnabled,
    onChanged: onAiHintSettingsChanged,
    abilities: [
      '演習で行き詰まったときに、段階的なヒント（着眼点 → 確かめ方 → 見直す場所）をもらう',
      'コンパイルエラーや実行時エラーの意味を、やさしい言葉で解説してもらう',
      '正解したあとに、自分のコードの改善点をレビューしてもらう',
    ],
    note: '使えるのは先生がヒントを許可した演習問題だけで、試験中は使えません。AIは答えそのものではなく、考える手がかりを返します。',
  },
};

const RECOMMENDED_MODELS = MODEL_CATALOG.filter((m) => m.category === 'recommended');

const WEBGPU_LABEL: Record<WebGpuState, { text: string; className: string; mark: string }> = {
  checking: { text: '確認中...', className: 'text-muted', mark: '…' },
  available: { text: '利用できます', className: 'text-success', mark: '✓' },
  'no-adapter': { text: 'GPUを使えません', className: 'text-danger', mark: '✗' },
  unsupported: { text: 'このブラウザは非対応', className: 'text-danger', mark: '✗' },
};

export function AiFeatureCard({ audience }: { audience: Audience }) {
  const config = AUDIENCE[audience];
  const [enabled, setEnabled] = useState(config.isEnabled);
  const [presetId, setPresetId] = useState(() => getSelectedModelPresetId(config.scope));
  const webGpu = useWebGpuState();

  useEffect(() => {
    const offEnabled = config.onChanged(() => setEnabled(config.isEnabled()));
    const offModel = onModelPresetChanged(() => setPresetId(getSelectedModelPresetId(config.scope)));
    // Another tab's settings page writes the same localStorage keys.
    const onStorage = () => {
      setEnabled(config.isEnabled());
      setPresetId(getSelectedModelPresetId(config.scope));
    };
    window.addEventListener('storage', onStorage);
    return () => {
      offEnabled();
      offModel();
      window.removeEventListener('storage', onStorage);
    };
  }, [config]);

  const model = getModelCatalogEntry(presetId);
  const defaultPresetId = DEFAULT_MODEL_PRESET_BY_SCOPE[config.scope];
  const gpu = WEBGPU_LABEL[webGpu];
  const blocked = webGpu === 'unsupported' || webGpu === 'no-adapter';

  const header = (
    <div className="card__header">
      <h3 id="ai-feature-heading" className="card__title">
        AI機能（{config.featureName}）
      </h3>
      <span className={enabled ? 'badge badge--success' : 'badge badge--neutral'}>
        {enabled ? '有効' : '無効'}
      </span>
    </div>
  );

  const blockedNotice = blocked && (
    <p className="callout callout--caution mb-3 p-2 text-xs">
      このブラウザではAI機能を使えません。WebGPUに対応したブラウザ（パソコン版の最新の Chrome または Edge
      など）で開いてください。対応ブラウザでも、GPUが無効になっている、または古いPCでは使えないことがあります。
    </p>
  );

  // Already opted in: just say so and point at the settings, no explanations.
  if (enabled) {
    return (
      <section className="card" aria-labelledby="ai-feature-heading">
        {header}
        <p role="status" aria-live="polite" className="mb-3 text-sm">
          このブラウザで{config.featureName}を有効にしています（{model.label}）。
        </p>
        {blockedNotice}
        <Link to="/settings/ai" className="btn btn--sunken btn--sm">
          AI機能の設定を開く
        </Link>
      </section>
    );
  }

  return (
    <section className="card" aria-labelledby="ai-feature-heading">
      {header}

      <div role="status" aria-live="polite">
        <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted">このブラウザ</dt>
          <dd className="m-0">未設定（オフ）</dd>
          <dt className="text-muted">WebGPU</dt>
          <dd className={`m-0 ${gpu.className}`}>
            <span aria-hidden="true">{gpu.mark} </span>
            {gpu.text}
          </dd>
          <dt className="text-muted">使用モデル</dt>
          <dd className="m-0">
            {model.label}（{model.approxSizeLabel}）
          </dd>
        </dl>
      </div>

      {blockedNotice}

      <h4 className="mb-1 text-sm font-bold">できること</h4>
      <ul className="mb-2 list-disc space-y-1 pl-5 text-sm">
        {config.abilities.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
      <p className="mb-3 text-xs text-muted">{config.note}</p>

      <h4 className="mb-1 text-sm font-bold">使うための条件</h4>
      <ul className="mb-2 list-disc space-y-1 pl-5 text-sm">
        <li>
          <span className="font-bold">WebGPUに対応したブラウザ</span>
          が必要です（パソコン版の最新の Chrome / Edge を推奨）。AIは今使っているPCの中で動くため、PCの GPU
          の性能で速さが決まります。
        </li>
        <li>
          初回だけAIモデルをダウンロードし、このブラウザに保存します。
          <span className="font-bold">モデルの性能に応じたディスクの空き容量</span>が必要です。
        </li>
        <li>入力した内容やコードはサーバーにも外部にも送られず、このPCの中だけで処理されます。</li>
      </ul>

      <table className="mb-2 w-full border-collapse text-sm">
        <caption className="sr-only">推奨モデルごとに必要なディスク容量</caption>
        <thead>
          <tr className="border-b border-default text-left text-xs text-muted">
            <th scope="col" className="py-1 font-normal">モデル</th>
            <th scope="col" className="py-1 text-right font-normal">容量</th>
          </tr>
        </thead>
        <tbody>
          {RECOMMENDED_MODELS.map((m) => (
            <tr key={m.id} className="border-b border-faint align-top">
              <td className="py-1">
                <span className={m.id === presetId ? 'font-bold' : undefined}>{m.label}</span>
                {m.id === defaultPresetId && <span className="badge badge--neutral ml-1">既定</span>}
                <span className="block text-xs text-muted">{m.description}</span>
              </td>
              <td className="py-1 text-right tabular-nums whitespace-nowrap">{m.approxSizeLabel}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mb-3 text-xs text-muted">
        性能の高いモデルほど回答の質は上がりますが、容量が大きく動作も重くなります。ダウンロード量より余裕を持った空き容量（目安として1.5倍程度）を確保してください。ほかのモデルは設定画面から選べます。
      </p>

      <Link to="/settings/ai" className="btn btn--primary btn--sm">
        AI機能を設定する
      </Link>
    </section>
  );
}
