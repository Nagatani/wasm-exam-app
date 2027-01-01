import type { WrittenFiles } from '../runner/writtenFiles';

// The files a Java program wrote in a browser 実行 (Demitasse keeps them in
// memory only). Shared by 実行's sample results, 自由入力で実行 and 自由に試す.

const MAX_OPEN = 3;

export function WrittenFileList({ written }: { written: WrittenFiles }) {
  const { files, omitted } = written;
  return (
    <div className="font-sans text-xs">
      <p className="font-semibold text-muted">プログラムが書いたファイル（実行が終わると消えます）</p>
      <div className="mt-1 space-y-1">
        {files.map((file) => (
          <details key={file.name} open={files.length <= MAX_OPEN} className="rounded bg-surface p-2">
            <summary className="cursor-pointer break-all">
              <span className="font-mono">{file.name}</span>
              <span className="ml-2 text-muted">
                {file.size.toLocaleString()} バイト{file.kind === 'binary' && '・文字ではないデータ（16進数で表示）'}
              </span>
            </summary>
            <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap font-mono">
              {file.content === '' ? <span className="text-muted">(空)</span> : file.content}
            </pre>
            {file.truncated && <p className="mt-1 text-muted">長いため、はじめの部分だけを表示しています。</p>}
          </details>
        ))}
      </div>
      {omitted > 0 && <p className="mt-1 text-muted">ほかに {omitted} 個のファイルがあります。</p>}
    </div>
  );
}
