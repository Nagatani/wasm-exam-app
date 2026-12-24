import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { addCourseAssistant, removeCourseAssistant } from '../../api/courses';
import type { CourseDetail } from '../../types/course';
import { ErrorText } from '../ErrorText';
import { HelpPopover } from '../HelpPopover';

/** The course's TAs: who may see its progress (server/src/lib/assistants.ts). */
export function CourseAssistants({
  courseId,
  assistants,
  onChange,
}: {
  courseId: string;
  assistants: CourseDetail['assistants'];
  onChange: (assistants: CourseDetail['assistants']) => void;
}) {
  const [number, setNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'TA の変更に失敗しました。');
    } finally {
      setBusy(false);
    }
  }

  function handleAdd(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      onChange((await addCourseAssistant(courseId, number.trim())).assistants);
      setNumber('');
    });
  }

  return (
    <section className="mt-8" aria-labelledby="assistants-heading">
      <h3 id="assistants-heading" className="mb-2 flex items-center gap-2 text-sm font-bold">
        TA（授業の補助）
        <HelpPopover
          label="TA について"
          text="TA は、自分のアカウントのメニュー「担当クラス（TA）」から、このクラスの受講者の受験状況（未受験・受験中・提出済み）と、演習で解いた問題を見られます。点数・コード・解答例・テストケース・パスワードは見られず、何も変更できません。このクラスの受講者は TA になれません。"
        />
      </h3>
      {assistants.length === 0 ? (
        <p className="text-sm text-muted">TA はいません。</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {assistants.map((a) => (
            <li key={a.id} className="flex items-center gap-2">
              <span>
                {a.studentNumber} {a.displayName}
              </span>
              <button
                type="button"
                className="btn btn--sm"
                disabled={busy}
                aria-label={`${a.displayName} を TA から外す`}
                onClick={() =>
                  void run(async () => {
                    await removeCourseAssistant(courseId, a.id);
                    onChange(assistants.filter((x) => x.id !== a.id));
                  })
                }
              >
                外す
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={handleAdd} className="mt-2 flex flex-wrap items-center gap-2">
        <input
          className="input input--sm"
          aria-label="TA にする人の学籍番号"
          placeholder="学籍番号"
          value={number}
          onChange={(e) => setNumber(e.target.value)}
        />
        <button type="submit" className="btn btn--sm" disabled={busy || !number.trim()}>
          TA に追加
        </button>
      </form>
      <ErrorText className="mt-1 text-sm">{error}</ErrorText>
    </section>
  );
}
