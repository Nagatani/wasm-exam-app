import { useEffect, useId, useRef, useState } from 'react';

// Boundary-value checklist for TaskEditorPage's test cases: quick-add a case
// or insert it into the bulk-add text.
interface BoundaryChecklistItem {
  id: string;
  label: string;
  hint: string;
  sampleInput: string;
}

const BOUNDARY_CHECKLIST_ITEMS: readonly BoundaryChecklistItem[] = [
  {
    id: 'zero',
    label: '0（ゼロ）',
    hint: 'ゼロ除算・符号判定・初期値 0 の抜け漏れ確認',
    sampleInput: '0',
  },
  {
    id: 'negative',
    label: '負数',
    hint: '負の入力・負の剰余・絶対値処理の確認',
    sampleInput: '-1',
  },
  {
    id: 'minmax',
    label: '最小・最大値',
    hint: '制約の下限・上限、オーバーフローやループ端の確認',
    sampleInput: '10000',
  },
  {
    id: 'single',
    label: '単一要素',
    hint: 'N = 1 の配列や1文字文字列でループが正しく動くか確認',
    sampleInput: '1\n0',
  },
  {
    id: 'whitespace',
    label: '空行・末尾空白',
    hint: '行末スペースや余分な改行による読み取り・比較ズレの確認',
    sampleInput: 'hello   ',
  },
  {
    id: 'float',
    label: '浮動小数点誤差',
    hint: '割り切れない小数（1/3 など）と誤差許容（FLOAT）の確認',
    sampleInput: '1 3',
  },
];

export function BoundaryChecklistPopover({
  busy,
  onAddCase,
  onInsertBulk,
}: {
  busy: boolean;
  onAddCase: (label: string, sampleInput: string) => void;
  onInsertBulk: (label: string, sampleInput: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const popoverId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={popoverId}
        className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover"
      >
        境界値チェックリスト
      </button>
      {open && (
        <div
          id={popoverId}
          role="region"
          aria-label="境界値チェックリスト"
          className="absolute right-0 top-full z-30 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-mp-border bg-mp-surface p-3 text-xs text-mp-fg shadow-xl sm:w-96"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="font-bold text-mp-fg">境界値チェックリスト</span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
              className="text-xs text-mp-cyan hover:underline"
            >
              閉じる
            </button>
          </div>
          <p className="mb-2 text-mp-muted">
            抜け漏れやすい代表的な境界条件です。1クリックで入力ひな形をテストケースや一括追加欄へ挿入できます。
          </p>
          <ul className="space-y-2">
            {BOUNDARY_CHECKLIST_ITEMS.map((item) => (
              <li
                key={item.id}
                className="rounded border border-mp-border bg-mp-bg p-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-bold text-mp-fg">{item.label}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onAddCase(item.label, item.sampleInput)}
                      className="rounded border border-mp-border bg-mp-surface px-1.5 py-0.5 text-[11px] font-semibold hover:bg-mp-surface-hover disabled:opacity-50"
                    >
                      + ケース追加
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onInsertBulk(item.label, item.sampleInput);
                        setOpen(false);
                      }}
                      className="rounded border border-mp-border bg-mp-surface px-1.5 py-0.5 text-[11px] font-semibold text-mp-cyan hover:bg-mp-surface-hover"
                    >
                      一括欄へ挿入
                    </button>
                  </div>
                </div>
                <p className="mt-0.5 text-[11px] text-mp-muted">{item.hint}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
