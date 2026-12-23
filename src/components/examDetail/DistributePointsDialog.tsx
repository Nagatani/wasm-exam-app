import { useState } from 'react';
import { distributePoints } from '../../lib/distributePoints';
import { ConfirmDialog } from '../ConfirmDialog';
import { NumberInput } from '../NumberInput';

/** 配点を均等に割り当てる: a total over all tasks. */
export function DistributePointsDialog({
  count,
  onClose,
  onApply,
}: {
  count: number;
  onClose: () => void;
  onApply: (points: number[]) => void;
}) {
  const [total, setTotal] = useState(100);
  const points = distributePoints(total, count);
  const [least, most] = [points[0], points.at(-1)];
  return (
    <ConfirmDialog
      open
      tone="primary"
      title="配点を均等に割り当て"
      message={`${count} 問の配点を、合計がちょうどになるように上書きします。すでに提出がある問題は、あとで再採点が必要です。`}
      confirmLabel="割り当てる"
      onConfirm={() => onApply(points)}
      onCancel={onClose}
    >
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor="points-total">合計</label>
        <NumberInput
          id="points-total"
          integer
          min={1}
          max={10000}
          className="input input--sm w-24"
          value={total}
          onValueChange={setTotal}
        />
        点
        <span className="text-muted">
          → 1問 {least === most ? least : `${least}〜${most}`} 点
        </span>
      </div>
    </ConfirmDialog>
  );
}
