import type { LocalBackup } from '../lib/localBackup';

function formatTime(ms: number): string {
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return d.toLocaleString('ja-JP', {
    ...(sameDay ? {} : { month: 'numeric', day: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Offer to restore editor code recovered from useCodeBackup. */
export function RestoreBackupBanner({
  backup,
  savedLabel,
  onRestore,
  onDiscard,
}: {
  backup: LocalBackup;
  // What the server copy is called on this page ("下書き" / "初期コード").
  savedLabel: string;
  onRestore: () => void;
  onDiscard: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 border-b border-warning bg-warning-soft px-4 py-2 text-sm text-warning"
    >
      <span className="flex-1">
        このブラウザに、保存されていない編集内容が残っています（{formatTime(backup.savedAt)} 時点）。
        復元しますか？ 復元しない場合は{savedLabel}が表示されたままになります。
      </span>
      <button
        type="button"
        onClick={onRestore}
        className="btn btn--warning btn--sm"
      >
        復元する
      </button>
      <button
        type="button"
        onClick={onDiscard}
        className="btn btn--outline btn--sm border-warning-soft font-normal"
      >
        破棄する
      </button>
    </div>
  );
}
