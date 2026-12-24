import { useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { ErrorText } from '../ErrorText';

/** 解答例から境界値を提案: which of the inputs to run and add (ai/boundaryInputs.ts). */
export function BoundarySuggestDialog({
  inputs,
  onAdd,
  onClose,
}: {
  inputs: string[];
  // Runs the solution and adds the cases; a rejection is shown here.
  onAdd: (inputs: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(inputs));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    setBusy(true);
    setError(null);
    try {
      await onAdd(inputs.filter((i) => chosen.has(i)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'テストケースを追加できませんでした。');
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      tone="primary"
      title="解答例から境界値を提案"
      message="解答例の条件に出てくる数の、前後の値を使った入力です。選んだ入力で解答例を実行し、その出力を期待される出力にして追加します（非公開のテストケースとして保存されます）。問題の制約に合わない入力は外してください。"
      confirmLabel={busy ? '実行中...' : `${chosen.size}件を追加`}
      confirmDisabled={busy || chosen.size === 0}
      onConfirm={() => void add()}
      onCancel={onClose}
    >
      <ul className="well mb-3 max-h-60 space-y-1 overflow-y-auto p-2 text-xs">
        {inputs.map((input) => (
          <li key={input}>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={chosen.has(input)}
                onChange={(e) =>
                  setChosen((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(input);
                    else next.delete(input);
                    return next;
                  })
                }
              />
              <pre className="whitespace-pre-wrap break-words">{input.trimEnd()}</pre>
            </label>
          </li>
        ))}
      </ul>
      <ErrorText className="mb-3 text-xs">{error}</ErrorText>
    </ConfirmDialog>
  );
}
