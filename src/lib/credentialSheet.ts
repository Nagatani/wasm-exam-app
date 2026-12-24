// What a teacher prints for the students' first login: one card per student to
// cut out, or the whole list to keep.

export interface Credential {
  studentNumber: string;
  displayName: string;
  initialPassword: string;
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const page = (title: string, style: string, body: string) =>
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font-family:sans-serif;margin:0;color:#000;background:#fff}.pw{font-family:monospace}${style}</style></head><body>${body}</body></html>`;

/** Ten to an A4 page, with dashed lines to cut along. */
export function credentialCards(courseName: string, siteUrl: string, rows: readonly Credential[]): string {
  const card = (r: Credential) => `<section>
<h2>${esc(courseName)}</h2>
<dl><dt>サイト</dt><dd>${esc(siteUrl)}</dd><dt>学籍番号</dt><dd class="pw">${esc(r.studentNumber)}</dd>
<dt>氏名</dt><dd>${esc(r.displayName)}</dd><dt>初期パスワード</dt><dd class="pw key">${esc(r.initialPassword)}</dd></dl>
<ol><li>サイトを開き、学籍番号と初期パスワードでログインします。</li><li>案内に従って、自分だけのパスワードに変更します。</li><li>変更したら、この紙は処分してください。</li></ol>
</section>`;
  return page(
    '初期パスワードのカード',
    `@page{size:A4;margin:10mm}main{display:grid;grid-template-columns:1fr 1fr}
section{box-sizing:border-box;height:55mm;padding:4mm 5mm;border:1px dashed #888;overflow:hidden;break-inside:avoid}
h2{font-size:12px;margin:0 0 2mm}dl{display:grid;grid-template-columns:auto 1fr;gap:1mm 3mm;margin:0 0 2mm;font-size:12px}
dt{color:#555}dd{margin:0;overflow-wrap:anywhere}.key{font-size:16px;font-weight:bold;letter-spacing:.05em}
ol{margin:0;padding-left:5mm;font-size:10px;line-height:1.4}`,
    `<main>${rows.map(card).join('')}</main>`,
  );
}

/** The teacher's own copy. */
export function credentialList(courseName: string, rows: readonly Credential[]): string {
  const row = (r: Credential) =>
    `<tr><th scope="row">${esc(r.studentNumber)}</th><td>${esc(r.displayName)}</td><td class="pw">${esc(r.initialPassword)}</td></tr>`;
  return page(
    '初期パスワード一覧',
    `main{padding:24px}h1{font-size:16px}table{border-collapse:collapse;width:100%}
th,td{border:1px solid #999;padding:6px 10px;text-align:left;font-size:13px}tbody th{font-weight:normal}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
p{font-size:12px;color:#555}`,
    `<main><h1>${esc(courseName)} — 初期パスワード一覧（教員の控え）</h1>
<p>全員の初期パスワードが載っています。生徒に回覧せず、配布には「初期パスワードのカード」を使ってください。生徒がパスワードを変更すると、初期パスワードは無効になります。</p>
<table><caption class="sr-only">${esc(courseName)}の初期パスワード一覧</caption><thead><tr><th scope="col">学籍番号</th><th scope="col">氏名</th><th scope="col">初期パスワード</th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></main>`,
  );
}
