import { useState } from 'react';
import { ApiError } from '../../api/client';
import { getMyCode } from '../../api/student';
import { codeExportFileName, codeExportMarkdown } from '../../lib/codeExport';
import { saveTextFile } from '../../lib/saveTextFile';
import { ErrorText } from '../ErrorText';

/** 自分のコードを保存: one Markdown file per course, made in the browser. */
export function SaveMyCode({ courses }: { courses: { id: string | null; name: string }[] }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(courseId: string | null) {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const data = await getMyCode(courseId);
      if (data.exams.length === 0) {
        setNotice('保存できるコードはまだありません。');
        return;
      }
      const name = codeExportFileName(data);
      saveTextFile(name, codeExportMarkdown(data));
      setNotice(`「${name}」を保存しました。`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存に失敗しました。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="mb-3 text-sm text-muted">
        演習で最後に正解したコード（なければ最新の提出）と自分用メモ、結果の詳細が公開された試験のコードを、クラスごとに1つのファイル（Markdown）にします。クラスが終わると見られなくなるので、残しておきたいときに使ってください。
      </p>
      <ul className="flex flex-wrap gap-2">
        {courses.map((c) => (
          <li key={c.id ?? ''}>
            <button type="button" className="btn" disabled={busy} onClick={() => void save(c.id)}>
              {c.name}のコードを保存
            </button>
          </li>
        ))}
      </ul>
      {notice && (
        <p role="status" className="mt-2 text-sm">
          {notice}
        </p>
      )}
      <ErrorText className="mt-2 text-sm">{error}</ErrorText>
    </>
  );
}
