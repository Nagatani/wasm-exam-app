import { useState } from 'react';
import { ApiError } from '../../api/client';
import { updateDisplayNames } from '../../api/students';
import { ErrorText } from '../ErrorText';
import type { NameDifference } from '../../types/course';

/** Existing accounts whose 氏名 isn't the roster's: take over the chosen ones. */
export function NameDifferences({
  differences,
  onUpdated,
}: {
  differences: NameDifference[];
  onUpdated: (count: number) => void;
}) {
  const [chosen, setChosen] = useState(() => new Set(differences.map((d) => d.studentNumber)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(studentNumber: string) {
    const next = new Set(chosen);
    if (!next.delete(studentNumber)) next.add(studentNumber);
    setChosen(next);
  }

  async function update() {
    setBusy(true);
    setError(null);
    try {
      const updates = differences
        .filter((d) => chosen.has(d.studentNumber))
        .map((d) => ({ studentNumber: d.studentNumber, displayName: d.roster }));
      await updateDisplayNames(updates);
      onUpdated(updates.length);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '氏名を変更できませんでした。');
      setBusy(false);
    }
  }

  return (
    <section aria-label="名簿と氏名が違うアカウント" className="callout callout--caution text-sm">
      <p className="mb-2 font-bold">登録済みの氏名が、名簿と違う生徒がいます（{differences.length}名）</p>
      <ul className="max-h-60 space-y-1 overflow-y-auto">
        {differences.map((d) => (
          <li key={d.studentNumber}>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={chosen.has(d.studentNumber)} onChange={() => toggle(d.studentNumber)} />
              <span>
                {d.studentNumber}：{d.current} → <strong>{d.roster}</strong>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="btn btn--sm mt-2"
        disabled={busy || chosen.size === 0}
        onClick={() => void update()}
      >
        {busy ? '変更中...' : `選んだ${chosen.size}名を名簿の氏名に変更`}
      </button>
      <ErrorText className="mt-2 text-sm">{error}</ErrorText>
    </section>
  );
}
