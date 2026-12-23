/** The whole page failed to render (ErrorBoundary in App). */
export function CrashPage() {
  return (
    <main id="main-content" className="page flex flex-col items-center justify-center gap-3 text-center">
      <h1 className="text-lg font-bold">画面を表示できませんでした</h1>
      <p role="alert">
        予期しないエラーが起きました。「再読み込み」を押してください。
        <br />
        入力中のコードは、保存前のものもこのブラウザに残っています（問題を開き直すと復元できます）。
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" className="btn btn--primary btn--lg text-sm" onClick={() => window.location.reload()}>
          再読み込み
        </button>
        {/* A full load, not a <Link>: whatever broke the page is gone after it. */}
        <a href="/" className="btn btn--lg text-sm">
          ダッシュボードへ戻る
        </a>
      </div>
      <p className="text-sm text-muted">繰り返すときは、担当の先生に知らせてください。</p>
    </main>
  );
}

/** One helper panel failed; the rest of the page goes on. */
export function CrashPanel({ name }: { name: string }) {
  return (
    <p role="alert" className="well p-2 text-xs text-caution">
      {name}を表示できませんでした。ほかの操作はそのまま続けられます。
    </p>
  );
}
