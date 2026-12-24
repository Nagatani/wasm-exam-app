import { useState } from 'react';
import { COMPARISON_MODE_LABEL, type ComparisonMode } from '../../lib/compareOutput';
import type { TaskSummary } from '../../types/exam';
import { ConfirmDialog } from '../ConfirmDialog';
import { NumberInput } from '../NumberInput';

export type GradingSettings = Partial<
  Pick<TaskSummary, 'comparisonMode' | 'floatTolerance' | 'allowPartialCredit' | 'aiHintEnabled' | 'aiHintMaxStage'>
>;

const KEEP = '';

/** 採点設定をまとめて変更: the same settings for every task of the exam. */
export function GradingSettingsDialog({
  count,
  practice,
  onClose,
  onApply,
}: {
  count: number;
  // Hints exist in a practice set only.
  practice: boolean;
  onClose: () => void;
  onApply: (settings: GradingSettings) => void;
}) {
  const [comparison, setComparison] = useState<ComparisonMode | typeof KEEP>(KEEP);
  const [tolerance, setTolerance] = useState(0.000001);
  const [partial, setPartial] = useState(KEEP);
  const [hint, setHint] = useState(KEEP);
  const settings: GradingSettings = {
    ...(comparison !== KEEP && { comparisonMode: comparison }),
    ...(comparison === 'FLOAT' && { floatTolerance: tolerance }),
    ...(partial !== KEEP && { allowPartialCredit: partial === 'on' }),
    ...(hint !== KEEP && { aiHintEnabled: hint !== 'off' }),
    ...(hint !== KEEP && hint !== 'off' && { aiHintMaxStage: Number(hint) }),
  };
  return (
    <ConfirmDialog
      open
      tone="primary"
      title="採点設定をまとめて変更"
      message={`${count} 問すべてに、選んだ設定を保存します。「変更しない」の項目はそのままです。すでに提出がある問題は、あとで再採点が必要です。`}
      confirmLabel="変更する"
      confirmDisabled={Object.keys(settings).length === 0}
      onConfirm={() => onApply(settings)}
      onCancel={onClose}
    >
      <div className="mb-4 space-y-3 text-sm">
        <label className="block">
          出力の比較方法
          <select
            className="input mt-1 w-full"
            value={comparison}
            onChange={(e) => setComparison(e.target.value as ComparisonMode | typeof KEEP)}
          >
            <option value={KEEP}>変更しない</option>
            {Object.entries(COMPARISON_MODE_LABEL).map(([mode, label]) => (
              <option key={mode} value={mode}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {comparison === 'FLOAT' && (
          <label className="block">
            許容誤差
            <NumberInput className="input mt-1 w-full" value={tolerance} onValueChange={setTolerance} min={0} exclusiveMin />
          </label>
        )}
        <label className="block">
          部分点
          <select className="input mt-1 w-full" value={partial} onChange={(e) => setPartial(e.target.value)}>
            <option value={KEEP}>変更しない</option>
            <option value="on">あり（正解したテストケースの割合）</option>
            <option value="off">なし（全問正解のときだけ得点）</option>
          </select>
        </label>
        {practice && (
          <label className="block">
            AIヒント
            <select className="input mt-1 w-full" value={hint} onChange={(e) => setHint(e.target.value)}>
              <option value={KEEP}>変更しない</option>
              <option value="off">許可しない</option>
              <option value="1">段階1まで許可</option>
              <option value="2">段階2まで許可</option>
              <option value="3">段階3まで許可</option>
            </select>
          </label>
        )}
      </div>
    </ConfirmDialog>
  );
}
