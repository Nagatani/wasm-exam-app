import { useEffect, useRef, useState } from 'react';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { SettingsSection } from '../components/layout/SideNavLayout';
import { getSelectedModelPresetId, MODEL_CATALOG, type ModelPresetId } from '../ai/aiModelConfig';
import { interruptGenerate, isWebGpuSupported } from '../ai/webllmEngine';
import { runAiEval } from '../ai/eval/aiEvalRunner';
import { clearProgress, loadProgress, saveProgress, type EvalConfig, type EvalReport } from '../ai/eval/evalProgress';
import { DRAFT_CASES, EXPLAIN_CASES, HINT_CASES } from '../ai/eval/evalCases';
import {
  formatRate,
  summarizeDrafts,
  summarizeExplanations,
  summarizeHints,
  summarizeTokens,
} from '../ai/eval/evalScoring';
import type { HintStage } from '../ai/aiHintContext';

// The real-model evaluation (src/ai/eval/): fixed cases through the app's
// own AI code on a chosen model, in this browser, so that a prompt or model
// change can be measured before and after. A developer tool, reached from
// 管理者メニュー → 開発・動作確認; nothing is saved on the server.

const SUITE_LABEL: Record<keyof EvalConfig['suites'], string> = {
  drafts: `下書き生成（${DRAFT_CASES.length}件）`,
  hints: `段階ヒント（${HINT_CASES.length}件 × 段階）`,
  explanations: `エラー解説（${EXPLAIN_CASES.length}件）`,
  tokens: 'トークン数の見積もり',
};

const seconds = (s: number | null) => (s === null ? '—' : `${s.toFixed(1)}秒`);

function download(report: EvalReport) {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ai-eval-${report.startedAt.replace(/[:.]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

// Keeps the screen (and so the computer, on idle) awake while measuring —
// on battery it would otherwise sleep and WebGPU would lose its device. The
// browser drops the lock whenever the page is hidden, so it is requested
// again when the page comes back. Not every browser has it; then the run
// relies on surviving the sleep (aiEvalRunner.ts).
function useWakeLock(active: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let disposed = false;
    const acquire = async () => {
      if (disposed || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (disposed) {
          void next.release();
          return;
        }
        lock = next;
        setHeld(true);
        next.addEventListener('release', () => setHeld(false));
      } catch {
        setHeld(false);
      }
    };
    void acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
      setHeld(false);
    };
  }, [active]);
  return held;
}

function ModelSelect({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: ModelPresetId;
  onChange: (id: ModelPresetId) => void;
  disabled: boolean;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="shrink-0 font-semibold">{label}</span>
      <select
        className="input input--sm"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as ModelPresetId)}
      >
        {MODEL_CATALOG.map((m) => (
          <option key={m.id} value={m.id}>
            {m.shortLabel}
          </option>
        ))}
      </select>
    </label>
  );
}

function Summary({ report }: { report: EvalReport }) {
  const drafts = summarizeDrafts(report.drafts);
  const hints = summarizeHints(report.hints);
  const explanations = summarizeExplanations(report.explanations);
  const tokens = summarizeTokens(report.tokens);
  const rows: Array<[string, string]> = [];
  if (drafts.runs > 0) {
    rows.push(
      ['下書き: 最終的に問題なし', formatRate(drafts.acceptable, drafts.runs)],
      ['下書き: 1本目がそのまま問題なし', formatRate(drafts.firstAcceptable, drafts.runs)],
      ['下書き: 自動修正（採用 / 試行）', `${drafts.repairsKept} / ${drafts.repairsTried}`],
      ['下書き: 平均の生成本数・時間', `${drafts.meanCandidates?.toFixed(2) ?? '—'}本・${seconds(drafts.meanSeconds)}`],
      ['下書き: 失敗', `${drafts.errors}件`],
    );
  }
  for (const h of hints) {
    rows.push([
      `ヒント${h.stage}: 直し方らしき表現 / 取り消し`,
      `${formatRate(h.flagged, h.runs)} / ${formatRate(h.errors, h.runs)}・平均${seconds(h.meanSeconds)}`,
    ]);
  }
  if (explanations.runs > 0) {
    rows.push([
      'エラー解説: 原因に触れた / 取り消し',
      `${formatRate(explanations.namesCause, explanations.runs)} / ${formatRate(explanations.errors, explanations.runs)}・平均${seconds(explanations.meanSeconds)}`,
    ]);
  }
  if (tokens.texts > 0) {
    rows.push([
      'トークン数: 実際 ÷ 見積もりの最大',
      `${tokens.maxRatio?.toFixed(2) ?? '—'}${tokens.underestimated.length > 0 ? `（見積もりを超えたもの: ${tokens.underestimated.join(', ')}）` : ''}`,
    ]);
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-default">
      <table className="w-full text-sm">
        <caption className="sr-only">計測結果の要約</caption>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-t border-default">
              <th scope="row" className="px-3 py-1.5 text-left font-normal text-muted">
                {k}
              </th>
              <td className="px-3 py-1.5 tabular-nums">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Every generated text, for reading through (a flag is only a pointer).
function Texts({ report }: { report: EvalReport }) {
  return (
    <div className="space-y-3 text-sm">
      {report.hints.map((h) => (
        <div key={`h-${h.caseId}-${h.stage}-${h.sample}`} className="well p-3">
          <p className="text-xs font-bold text-muted">
            ヒント{h.stage}・{h.caseId}・{h.sample}回目
            {h.flagged.length > 0 && <span className="ml-2 text-warning">要確認: {h.flagged.join(' / ')}</span>}
          </p>
          <p className="mt-1 whitespace-pre-wrap">{h.text ?? `（${h.error}）`}</p>
        </div>
      ))}
      {report.explanations.map((e) => (
        <div key={`e-${e.caseId}-${e.sample}`} className="well p-3">
          <p className="text-xs font-bold text-muted">
            エラー解説・{e.caseId}・{e.sample}回目{!e.namesCause && <span className="ml-2 text-warning">原因に触れていない</span>}
          </p>
          <p className="mt-1 whitespace-pre-wrap">{e.text ?? `（${e.error}）`}</p>
        </div>
      ))}
      {report.drafts.map((d) => (
        <div key={`d-${d.caseId}-${d.sample}`} className="well p-3">
          <p className="text-xs font-bold text-muted">
            下書き・{d.caseId}・{d.sample}回目・{d.acceptable ? '問題なし' : '問題あり'}・生成{d.candidates.length}本
            {d.autoRepairNote && `・${d.autoRepairNote}`}
          </p>
          {d.error && <p className="mt-1">（{d.error}）</p>}
          {d.warnings.map((w) => (
            <p key={w} className="mt-1 text-xs text-warning">
              ⚠️ {w}
            </p>
          ))}
          {d.statementMarkdown && <p className="mt-1 whitespace-pre-wrap">{d.statementMarkdown}</p>}
          {d.solutionCode && <pre className="mt-1 overflow-x-auto text-xs">{d.solutionCode}</pre>}
        </div>
      ))}
    </div>
  );
}

export function AiEvalPage() {
  const [assistPresetId, setAssistPresetId] = useState<ModelPresetId>(() => getSelectedModelPresetId('assist'));
  const [hintPresetId, setHintPresetId] = useState<ModelPresetId>(() => getSelectedModelPresetId('hint'));
  const [samples, setSamples] = useState(3);
  const [suites, setSuites] = useState<EvalConfig['suites']>({
    drafts: true,
    hints: true,
    explanations: true,
    tokens: true,
  });
  const [hintStages, setHintStages] = useState<HintStage[]>([1, 2, 3]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  // The last run's report, saved after every record: a run that a reload
  // (or the browser discarding the tab) cut short can be continued.
  const [report, setReport] = useState<EvalReport | null>(() => loadProgress(localStorage));
  const [error, setError] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const wakeLockHeld = useWakeLock(running);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const unfinished = !running && report !== null && !report.finishedAt;

  async function handleRun(resume?: EvalReport) {
    const controller = new AbortController();
    controllerRef.current = controller;
    setRunning(true);
    setError(null);
    setSaveFailed(false);
    if (resume) {
      setAssistPresetId(resume.config.assistPresetId);
      setHintPresetId(resume.config.hintPresetId);
      setSamples(resume.config.samples);
      setSuites(resume.config.suites);
      setHintStages(resume.config.hintStages);
    } else {
      setReport(null);
      clearProgress(localStorage);
    }
    try {
      const final = await runAiEval(
        { assistPresetId, hintPresetId, samples, suites, hintStages },
        (r, text) => {
          setReport(r);
          setProgress(text);
          if (!saveProgress(localStorage, r)) setSaveFailed(true);
        },
        controller.signal,
        resume,
      );
      setReport(final);
    } catch (err) {
      setError(err instanceof Error ? err.message : '計測に失敗しました。');
    } finally {
      controllerRef.current = null;
      setRunning(false);
    }
  }

  function handleDiscard() {
    clearProgress(localStorage);
    setReport(null);
  }

  function handleAbort() {
    controllerRef.current?.abort();
    interruptGenerate();
  }

  const nothingSelected = !Object.values(suites).some(Boolean) || (suites.hints && hintStages.length === 0);

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '管理者メニュー', to: '/teacher/admin/dev' },
          { label: 'AI機能の実機計測' },
        ]}
      />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader
          title="AI機能の実機計測"
          description="決まった問題・バグ・エラーの組を、このブラウザで実際のモデルに処理させ、結果を集計します。プロンプトやモデルを変える前後で比べるための開発用ツールです。結果はサーバーに保存されません。"
        />
        {unfinished && report && (
          <div className="callout callout--caution mb-4 space-y-2 px-3 py-2 text-sm" role="status">
            <p>
              前回の計測（{new Date(report.startedAt).toLocaleString()} 開始）が途中で止まっています。記録済み:
              下書き {report.drafts.length}件・ヒント {report.hints.length}件・エラー解説 {report.explanations.length}件。
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => void handleRun(report)}
                disabled={!isWebGpuSupported()}
              >
                続きから再開する
              </button>
              <button type="button" className="btn btn--sm" onClick={() => download(report)}>
                途中までを JSON で保存
              </button>
              <button type="button" className="btn btn--sm" onClick={handleDiscard}>
                破棄する
              </button>
            </div>
          </div>
        )}
        {!isWebGpuSupported() && (
          <p className="callout callout--caution mb-4 px-3 py-2 text-sm" role="status">
            このブラウザは WebGPU に対応していないため、計測できません。
          </p>
        )}
        <SettingsSection
          title="計測の設定"
          description="モデルが未ダウンロードなら、最初にダウンロードします。全部を3回ずつ実行すると、4B モデルで1時間前後かかります。計測中は画面がスリープしないようにし、それでもスリープしたら、そのとき処理中だったケースを最初からやり直します。進捗はこのブラウザに保存されるので、ページを再読み込みしても続きから再開できます。"
        >
          <div className="space-y-3">
            <ModelSelect label="作問サポートのモデル" value={assistPresetId} onChange={setAssistPresetId} disabled={running} />
            <ModelSelect label="ヒント・エラー解説のモデル" value={hintPresetId} onChange={setHintPresetId} disabled={running} />
            <fieldset disabled={running} className="space-y-1 text-sm">
              <legend className="font-semibold">計測するもの</legend>
              {(Object.keys(SUITE_LABEL) as Array<keyof EvalConfig['suites']>).map((key) => (
                <label key={key} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={suites[key]}
                    onChange={(e) => setSuites((s) => ({ ...s, [key]: e.target.checked }))}
                  />
                  {SUITE_LABEL[key]}
                </label>
              ))}
              <div className="flex items-center gap-3">
                <span>ヒントの段階:</span>
                {([1, 2, 3] as const).map((stage) => (
                  <label key={stage} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={hintStages.includes(stage)}
                      onChange={(e) =>
                        setHintStages((st) =>
                          e.target.checked ? [...st, stage].sort() : st.filter((x) => x !== stage),
                        )
                      }
                    />
                    {stage}
                  </label>
                ))}
              </div>
              <label className="flex items-center gap-2">
                各ケースの回数:
                <select className="input input--sm" value={samples} onChange={(e) => setSamples(Number(e.target.value))}>
                  {[1, 2, 3, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}回
                    </option>
                  ))}
                </select>
              </label>
            </fieldset>
            <div className="flex items-center gap-2">
              {running ? (
                <button type="button" className="btn" onClick={handleAbort}>
                  中断
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => void handleRun()}
                  disabled={nothingSelected || !isWebGpuSupported()}
                >
                  計測を始める
                </button>
              )}
              {report?.finishedAt && (
                <button type="button" className="btn" onClick={() => download(report)}>
                  結果を JSON で保存
                </button>
              )}
            </div>
            {running && (
              <p className="text-sm text-muted" role="status">
                {progress}
                {!wakeLockHeld && '（画面のスリープを止められていません。電源につなぐか、スリープまでの時間を延ばしてください）'}
              </p>
            )}
            {saveFailed && (
              <p className="text-sm text-warning">
                進捗をこのブラウザに保存できませんでした。再読み込みすると続きから再開できません。
              </p>
            )}
            {error && (
              <p className="callout callout--danger px-3 py-2 text-sm" role="alert">
                {error}
              </p>
            )}
          </div>
        </SettingsSection>
        {report && (
          <>
            <SettingsSection
              title="結果の要約"
              description={`作問: ${report.models.assist} / ヒント: ${report.models.hint}${report.aborted || !report.finishedAt ? '（途中まで）' : ''}${report.sleepRetries ? `。スリープのためやり直した処理: ${report.sleepRetries}件` : ''}。「直し方らしき表現」はケースごとの目印に一致したもので、判定ではありません。下の本文を読んで確かめてください。`}
            >
              <Summary report={report} />
            </SettingsSection>
            <SettingsSection title="生成された文章" description="ヒント・エラー解説・下書きの本文です。">
              <Texts report={report} />
            </SettingsSection>
          </>
        )}
      </main>
    </div>
  );
}
