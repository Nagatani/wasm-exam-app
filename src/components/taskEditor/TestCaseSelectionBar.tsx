import { useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';

/** Above the test case list: choose several, then delete them or switch サンプル / 非公開. */
export function TestCaseSelectionBar({
  total,
  selected,
  busy,
  onSelectAll,
  onSetSample,
  onDelete,
}: {
  total: number;
  selected: number;
  busy: boolean;
  onSelectAll: (all: boolean) => void;
  onSetSample: (isSample: boolean) => void;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 px-3 text-sm">
      <label className="flex items-center gap-2 text-muted">
        <input
          type="checkbox"
          checked={selected === total}
          ref={(el) => {
            if (el) el.indeterminate = selected > 0 && selected < total;
          }}
          onChange={(e) => onSelectAll(e.target.checked)}
        />
        すべて選択
      </label>
      {selected > 0 && (
        <>
          <span role="status">{selected}件を選択中</span>
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => onSetSample(true)}>
            サンプルにする
          </button>
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => onSetSample(false)}>
            非公開にする
          </button>
          <button
            type="button"
            className="btn btn--sm btn--danger btn--outline"
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            選択したものを削除
          </button>
        </>
      )}
      <ConfirmDialog
        open={confirming}
        title="テストケースをまとめて削除"
        message={`選択した ${selected} 件のテストケースを削除します。この操作は取り消せません。よろしいですか？`}
        confirmLabel="削除する"
        onConfirm={() => {
          setConfirming(false);
          onDelete();
        }}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
