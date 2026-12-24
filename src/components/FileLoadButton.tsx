import { useState } from 'react';
import { decodeText } from '../lib/decodeText';

interface FileLoadButtonProps {
  label?: string;
  accept?: string;
  maxBytes?: number;
  onLoaded: (text: string, fileName: string) => void;
}

function formatLimit(bytes: number): string {
  return bytes >= 1_000_000 ? `${Math.floor(bytes / 1_000_000)}MB` : `${Math.floor(bytes / 1000)}KB`;
}

/**
 * Small "read a text file into a textarea" control — the file's content is
 * handed to the caller (who puts it wherever a paste would go) rather than
 * submitted directly, so the teacher still reviews/edits it before whatever
 * "add"/"create" button actually sends it. Shared by every bulk-paste panel
 * that also accepts a file (test cases, course rosters) so the size limit
 * and error handling live in one place.
 */
export function FileLoadButton({
  label = 'ファイルから読み込む',
  accept = '.txt,.csv,text/plain,text/csv',
  maxBytes = 2_000_000,
  onLoaded,
}: FileLoadButtonProps) {
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);

  async function handleFile(file: File) {
    setError(null);
    if (file.size > maxBytes) {
      setError(`ファイルが大きすぎます（${formatLimit(maxBytes)}まで）。`);
      return;
    }
    try {
      const { text, shiftJis } = decodeText(await file.arrayBuffer());
      setLoaded(`${file.name} を${shiftJis ? ' Shift_JIS として' : ''}読み込みました。`);
      onLoaded(text, file.name);
    } catch {
      setError('ファイルを読み込めませんでした。');
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="btn btn--sunken btn--sm cursor-pointer focus-within:outline-2 focus-within:outline-accent focus-within:outline-offset-2 px-2">
        {label}
        <input
          type="file"
          accept={accept}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void handleFile(file);
          }}
        />
      </label>
      {loaded && !error && (
        <span className="text-xs text-muted">{loaded}</span>
      )}
      {error && <span role="alert" className="text-xs text-danger">{error}</span>}
    </div>
  );
}
