# フロントエンドの CSS 設計

フロントエンドのスタイルは、フレームワークを使わない素の CSS です（Vite が `@import` をまとめるだけで、ほかのビルド処理はありません）。見た目の調整や作り直しを、決まった場所を変えるだけで進められるように、次の 3 つの考え方で組み立てています。

1. **デザイントークン**：色・余白・文字サイズ・角丸などの値は 1 か所（`src/styles/tokens.css`）にだけ書き、ほかはすべて CSS 変数で参照します。
2. **カスケードレイヤー**：`@layer` で優先順位を固定し、詳細度やファイルの読み込み順で勝ち負けが決まらないようにします。
3. **コンポーネント ＋ 少数の補助クラス**：名前のある部品（ボタン、入力欄、カードなど）はコンポーネント用のクラスにまとめます。余白や配置などの一時的な調整だけを、数を絞った補助クラス（ユーティリティ）で書きます。

## ファイル構成

```
src/index.css                 # 入口。レイヤーの順番の宣言と @import だけ
src/styles/
├── tokens.css                # デザイントークン（パレット → 意味づけした色、余白・文字・角丸・影）
├── reset.css                 # ブラウザ既定のスタイルの打ち消し
├── base.css                  # 文書全体の既定（body の色、フォーカスリング、動きを減らす設定、印刷）
├── components/
│   ├── page.css              # ページの枠、ページタイトル、リンク、スキップリンク、ダイアログ、表の縞、進捗バー
│   ├── button.css            # .btn、.icon-btn
│   ├── form.css              # .input、.field-label
│   ├── surface.css           # .card、.well、.callout、.badge
│   ├── navigation.css        # 上部のバー、ドロワー、パンくず、ページ見出し、タブ、サイドメニュー、絞り込みボタン
│   ├── layout.css            # ページ本文の幅、区画（.page-section・.section-header）、カードの見出し行、集計の帯（.stat-strip）
│   ├── markdown.css          # 問題文（MarkdownBody）の組版
│   └── auth.css              # ログイン・新規登録などの背景とカード
└── utilities.css             # 補助クラス（mt-2、text-sm、md:flex-row など）
```

## レイヤーの順番

`src/index.css` の先頭で次の順に宣言しています。後ろのレイヤーほど優先されます。

| レイヤー | 内容 |
|---|---|
| `tokens` | CSS 変数の定義だけ |
| `reset` | 余白・リスト・フォーム部品などの既定を打ち消す |
| `base` | 要素ごとの既定（`body`、`:focus-visible` など） |
| `components` | 名前のある部品 |
| `utilities` | 補助クラス。部品の既定を上書きできる（例：`btn btn--sm w-full`） |

`markdown.css` だけはレイヤーに入れていません。問題文の組版（行間など）を、外側の要素に付いた補助クラスより優先させるためです。数式（`.math` / `.math-block`）の配置もここにあります。KaTeX 自身の CSS（`katex/dist/katex.min.css`）は `src/lib/katexRender.ts` が読み込み、数式を含む問題文を開いたときだけ別ファイルとして届きます。

## デザイントークン

- **パレット**（`--pal-*`）はテーマごとに1組あり、`<html data-theme>` で切り替わります。`white`（純白に無彩色のグレー、アクセントは GitHub Light 系）・`light`（Solarized Light）・`dark`（Monokai Pro、既定）・`black`（純黒に無彩色のグレー、アクセントは GitHub Dark 系）の4つで、Monaco エディタのテーマ（`src/runner/monacoThemes.ts` の `EDITOR_THEMES`）も同じ系統の配色と同じ背景色です。テーマの一覧は `src/lib/theme.ts` の `THEMES` で、増やすときはここ・`tokens.css`・`EDITOR_THEMES` に追加します（値の過不足・エディタとの背景色の一致・コントラストは `src/lib/theme.test.ts` が検査します）。各テーマは `color-scheme` も指定し、チェックボックスやスクロールバーなどブラウザ標準の部品の明暗を合わせます。`data-theme` は要素にも付けられ、その中の `--color-*` はそのテーマの色になります（テーマ選択の見本 `.theme-picker` で使用）。ページ側のアクセント色は、色相を保ったまま明度だけを調整し、文字として使っても白文字を載せても WCAG AA（4.5:1）を満たすようにしています。同じ色を薄く敷いた背景（`.badge`・`.callout`・`bg-*-soft`）とボタン面の上の色文字は、`--ink`（65%）の割合で本文色を混ぜます。エディタの構文色も、元の配色の色相を保ったまま、背景に対して文字は 4.5:1、行番号は 3:1 を満たす濃さにしています（`src/lib/theme.test.ts` が検査します）。**`tokens.css` 以外では使いません。**
- **意味づけした色**（`--color-*`）を部品と補助クラスが使います。

  | 変数 | 用途 |
  |---|---|
  | `--color-bg` / `--color-surface` / `--color-surface-hover` | ページ背景 / カードなどの面 / ホバー時や一段持ち上げた面 |
  | `--color-border` / `--color-border-strong` | 罫線 / フォーム部品やボタンの枠（コントラスト 3:1 を確保） |
  | `--color-control` / `--color-control-hover` / `--shadow-control` | 枠付きボタン（`.btn`、`.icon-btn--boxed`）の面 / ホバー時 / 影（ホワイトとライトのみ）。カードの上でもボタンと分かるよう、面より一段浮かせた色 |
  | `--color-text` / `--color-text-muted` / `--color-on-accent` | 本文 / 補足 / 塗りつぶしたボタン上の文字 |
  | `--color-accent` / `--color-success` / `--color-warning` / `--color-caution` / `--color-danger` / `--color-highlight` | 役割ごとの色（主要操作、正解、注意、軽い注意、エラー・削除、強調） |

- **スケール**：`--space-N`（N × 0.25rem）、`--text-xs`〜`--text-2xl`（行の高さは比率で指定）、`--radius-*`、`--shadow-*`、`--ease` / `--duration` / `--duration-drawer`、`--topbar-height`（上部のバーとドロワーの見出しの高さ）。
- 配色を変えるときは、パレットか、意味づけした色の割り当てを変えます。たとえば「主要操作の色を変える」なら `--color-accent` の割り当てを変えるだけで、ボタン・リンク・バッジがまとめて変わります。

## コンポーネント

| クラス | 用途と修飾子 |
|---|---|
| `.btn` | ボタン（`<button>` のほか、ボタンとして使う `<a>`・`<Link>`・`<label>` にも付ける）。見た目：既定（面の色）・`--sunken`（カードの上に置くとき、ページ背景色）・`--outline`（透明）・`--quiet`。色付きの枠：`--danger`・`--accent`。塗りつぶし：`--primary`・`--success`・`--highlight`・`--warning`・`--danger-solid`。大きさ：`--xs`・`--sm`・既定・`--lg`・`--xl`（ログイン画面など）。幅いっぱい：`--block` |
| `.icon-btn` | ↑ ↓ などの小さな記号ボタン。枠付きは `--boxed` |
| `.input` | `<input>`・`<select>`・`<textarea>`。`--sm`・`--xs`・`--lg`・`--surface` |
| `.field-label` | 入力欄のラベル。`--sm` |
| `.theme-picker` | 表示テーマの選択（`ThemePicker`。各テーマの見本を並べたラジオボタン） |
| `.card` | 面の色のパネル。`--compact`・`--tight`・`--flush`（余白なし）・`--divided`（子要素の間に罫線） |
| `.well` | カードの中に置く、へこんだ箱（ページ背景色）。`--surface` |
| `.callout` | 色付きのお知らせ枠（余白は 0.75rem。変えたいときだけ補助クラスで指定）。`--accent`・`--success`・`--warning`・`--caution`・`--danger`・`--highlight`（文字色は補助クラスで指定） |
| `.badge` | 小さなラベル。色は `.callout` と同じ＋`--neutral`（灰色）。塗りつぶしは `--solid` |
| `.page` / `.page-title` / `.link` / `.skip-link` | ページの枠 / ページ見出し / 本文中のリンク / 「本文へスキップ」 |
| `.dialog-backdrop` / `.progress-indeterminate` | モーダルの外枠 / 進み具合が分からない処理の進捗バー |
| `.data-table`（`.data-table-box` の中） | 生徒の長い表。箱の中でスクロールし、見出しと `.data-table__pin` の列を固定する。1人を1つの `<tbody>` にする（詳細の行を開いても縞模様がずれない） |
| `.task-col-left` / `-center` / `-right` | 解答画面の3列。`lg`（64rem）以上で3列、`md`〜`lg` では実行結果がエディタの下に入る |
| `.markdown-body` / `.auth-bg` / `.auth-card` | 問題文 / ログイン系画面の背景とカード |
| `.topbar`（`__brand`・`__end`）/ `.topbar-btn`（`--avatar`）/ `.brand-mark` / `.avatar`（`--lg`） | 画面上部のバー（`.page` の余白 `--page-pad` を打ち消して画面幅いっぱいに広がる。印刷時は非表示）/ メニュー（アバター）のボタン / アプリのマーク / 頭文字のアイコン |
| `.breadcrumbs`（`__item`・`__link`・`__current`） | パンくずリスト。狭い画面では親と現在の2つだけ表示 |
| `.drawer`（`--left`・`--right`、`.is-open`）/ `.nav-list`（`__link`・`__count`） | 画面端から出るメニュー（`__scrim`・`__panel`・`__header`・`__body`・`__footer`・`__divider`・`__group-label`・`__row`）/ メニューやサイドメニューの縦のリンク一覧（現在のページは `aria-current="page"` で強調） |
| `.page-header`（`__title`・`__titles`・`__actions`・`__description`）/ `.underline-nav` | ページの見出し行 / 下線のタブ（リンク。現在のタブは `aria-current="page"`） |
| `.side-nav-layout` / `.side-nav`（`__group`・`__heading`）/ `.subhead`（`--danger`）/ `.settings-section` / `.danger-zone` | 設定系の画面の「左にサイドメニュー・右に内容」（狭い画面では横スクロールの列）/ 罫線付きの節見出し / 節の間隔 / 取り消せない操作の枠 |
| `.segmented`（`__button`） | つながったトグルボタン（一覧の絞り込みなど。`aria-pressed` で選択中を示す） |

命名は BEM に近い形です。部品名に `--修飾子` を付け、状態は `.is-*` で表します（例：`.input.is-drop-target`）。

## 画面の骨組み（React の部品）

受験・演習の問題画面など全画面で作業する画面を除き、どの画面も同じ骨組みで組みます。部品は `src/components/layout/` にあり、上の CSS 部品を使います。

```
<div className="page">
  <TopBar breadcrumbs={[{ label: 'ダッシュボード', to: '/teacher' }, { label: '今の画面' }]} />
  <main id="main-content" tabIndex={-1} className="outline-none">
    <PageHeader title="…" description="…" actions={…}>   {/* 必要なら <UnderlineNav> を子に */}
    …
  </main>
</div>
```

| 部品 | 役割 |
|---|---|
| `TopBar` | アプリのマーク・パンくず（`Breadcrumbs`）・メニュー（`UserDrawer`、アバターから右に開く。ページとアカウントの項目をまとめた唯一のメニュー）。未保存の変更がある画面は `beforeNavigate={confirmLeaveIfDirty(dirty)}` を渡す（バー・ドロワー内のリンクすべてに効く） |
| `Drawer` | 画面端のメニューの土台（背景・✕・Esc で閉じる、開いている間はフォーカスを閉じ込める、閉じたら開いたボタンに戻す、`<body>` 直下に描画）。`UserDrawer` が使う |
| `navigation.ts` | メニューの行き先（役割ごとの `MAIN_NAV`、アカウントの `ACCOUNT_NAV`）。行き先を増やすときはここに足す |
| `PageHeader` / `UnderlineNav` | ページの見出し行 / ページを切り替えるタブ（各タブが別の URL）。試験の画面は `ExamPageHeader`（`components/examDetail/`）でタブ「問題・成績（演習の状況）・印刷・設定」をそろえる |
| `SideNavLayout` / `SettingsSection` | 設定・管理者メニューの「左にサイドメニュー・右に内容」と、その中の節（各項目は別の URL：`/settings/:section`、`/teacher/admin/:section`） |
| `GuardedLink` | `beforeNavigate` で確認してから移動するリンク |
| `PageError` | データを読めなかったときの画面（上部のバーは残る） |
| `SegmentedControl`（`components/`） | 絞り込みなどのつながったトグルボタン |
| `Section` | ページの中の見出し付きの区画（見出し・件数などの補足・右端の操作）。区画どうしの間隔は CSS が決める（`layout.css` の `.page-section`） |
| `StatStrip` | 集計値を1つの枠に横並びで表示（狭い画面では折り返す）。数値に色を付けるのは意味があるとき（`tone`：問題・成功など）だけ |
| `.main-aside`（CSS） | ダッシュボードの「主な一覧＋右のサイド欄」。`lg` 未満は1列（サイド欄は一覧の下）。サイド欄のカードは `.main-aside__cards` に入れると、`md`〜`lg` では2列に並ぶ。同じカードをサイド欄なしの単独ページに置くときは `--wide` を付けると `lg` 以上でも2列のまま |
| `.list-row`（CSS） | 一覧の1行（`__main` のリンクにタイトル `__title` と補足 `__meta`、右に `__badges`、最後に「…」メニュー） |
| `MenuButton`（`components/`） | 押すと操作の一覧が開くボタン（「＋ 新規作成」や各行の「…」）。あまり使わない操作は行に並べずここに入れる |
| `.form-actions`（CSS） | 長いフォームの保存ボタンの行。画面の下に固定される（試験の設定タブ、問題編集の基本情報） |
| `.editor-layout`（CSS） | 問題編集の基本情報：左に問題文とコード、`lg` 以上で右に採点・問題バンクの設定（スクロールに追従）、下に `.form-actions` |
| `.tc-row`（CSS） | 問題編集のテストケース1件（見出し行を押すと1行の要約に折りたたむ） |
| `.list-detail`（CSS） | クラス管理：左に項目の一覧（`__item`、選択中は `aria-current`）、`lg` 以上で右に選んだ項目の詳細 |

### 幅と余白

- `<main>` の幅は `--content-wide`（80rem）までで中央に寄せます（`layout.css`）。設定・管理者メニューのように狭くしたい画面は、`<main>` に `max-w-5xl` などを足します。
- 余白は3段階に統一します。区画（`Section`）の間は 2rem、区画の見出しと中身の間は 1rem、関連する項目の間は 0.5rem（`gap-2` / `space-y-2`）。区画の間に `mt-*` / `mb-*` を足さないでください。
- カードの中の見出し行は `.card__header`（`.card__title` と `.card__meta`）でそろえます。
- 枠（`.card`）を重ねて入れ子にしないでください。一覧・表・目立たせたいもの以外は、見出しと区切り線でまとめます。

全画面で作業する画面（`StudentTaskPage`・`PracticeTaskPage`・`TaskPreviewPage`・`SandboxPage`・`StudentExamFinishedPage`）は上部のバーを使わず、自前のヘッダーに `UserDrawer`（右に開く1つのメニューに、ページ・アカウント・テーマ・ログアウトをまとめたもの）を置きます。初回ログイン時の強制パスワード変更（`ChangePasswordPage`）は、変更を済ませる前にほかの画面へ移れないよう、メニューを置かずログアウトのリンクだけにしています。ふだんのパスワード変更は設定画面の「パスワードの変更」（`/settings/password`）です。

問題を解く3つの画面（`StudentTaskPage`・`PracticeTaskPage`・`TaskPreviewPage`）は `.task-page` > `.task-main` で組みます。`md` 以上ではページがちょうど画面の高さになり、左右の列は自分の中でスクロールし、中央の `.task-editor-slot` に置いた `CodeEditor height="fill"` が残りの高さを埋めます（`md` 未満は縦積みでページがスクロールし、エディタは固定の高さ）。列幅と左右の列の表示は `useTaskLayout`（`src/lib/taskLayout.ts`、ブラウザごとに保存）が持ち、境界は `ColumnDivider`（`.column-divider` と持ち手 `__grip`）、表示切り替えはエディタ上部の `TaskColumnToggles`（`aria-pressed` のボタン）です。隠した列は `hidden` 属性で消すだけで、アンマウントしないので中の状態（自由入力の入力欄など）は残ります。

## 補助クラス（ユーティリティ）

- 余白（`mt-2`、`px-3`、`gap-2`、`space-y-2`）、配置（`flex`、`items-center`、`md:flex-row`）、大きさ（`w-full`、`max-h-48`）、文字（`text-sm`、`font-bold`、`truncate`）、色（`text-muted`、`bg-success-soft`、`border-warning-soft`）などです。
- 色の補助クラスは意味づけした名前だけで、パレットの名前（cyan など）は使いません。
- 状態と画面幅の接頭辞：`hover:` `focus:` `disabled:` `md:` など（`sm` 40rem・`md` 48rem・`lg` 64rem）。
- **アプリが実際に使うものだけを定義した、閉じた集合**です。使わないクラスは定義しません。

## 書くときの決まり

1. 名前を付けられるもの（「結果の表」「状態のピル」など）は、コンポーネントとして `components/` に書きます。
2. 同じ補助クラスの組み合わせが 3 か所以上に出てきたら、コンポーネントに格上げします。補助クラスを増やして済ませないでください。
3. 新しい補助クラスが必要なときは、トークンの値を使って `utilities.css` の該当する区分に追加します（任意の値を直接書かない）。
4. 生の色や数値を書くのは `tokens.css` だけです。ほかのファイルは `var(--…)` で参照します（SVG の `fill` / `stroke` も同様です。`DashboardCharts.tsx` を参照）。
5. フォーム部品の枠は、フォーカスしていないときに `--color-border-strong` を使います（WCAG 1.4.11）。`.input` には組み込み済みです。

## 見た目を大きく変えるときの進め方

- 色・角丸・影・文字の大きさ：`tokens.css` を変えます。
- ボタン・入力欄・カードなどの形：`components/` の該当ファイルを変えます。使っている画面すべてに反映されます。
- 画面ごとのレイアウト：その画面の TSX の補助クラスを変えます。手を入れる画面の中で繰り返し出てくる組み合わせは、そのタイミングでコンポーネントに格上げしてください。

## 画面の言葉と表示の形

同じものには、どの画面でも同じ言葉を使います。

| もの | 言葉 |
|---|---|
| 教える人 | 生徒の画面とログイン前の画面では「先生」、教員の画面とガイドでは「教員」 |
| 授業の単位（`courses`） | 「クラス」（「講義」は授業そのものを指すときだけ） |
| 試験・演習の1問 | 「問題」 |
| 採点されない試し実行 | 「実行」（記録・採点されるのは「提出」「最終提出」） |
| 判定 | 生徒の画面では日本語を先に出して「不正解（WA）」（`src/lib/status.ts` の `statusLabel()`）。教員の表では略語のまま |
| 値がないとき | 「—」（`src/lib/noValue.ts` の `NO_VALUE`） |

- **日時**（`src/lib/datetime.ts`）：一覧は `formatDateTime()`（秒なし）、締切と開始は曜日の付く `formatDayTime()`、秒が要るところは `title` に `formatDateTimeSeconds()`。
- **エラー**は `ErrorText`（`role="alert"` が付く）、**何もないとき**は `EmptyState`、読み込みの失敗は `LoadErrorNotice` / `PageError`。
- **記号**：カラー絵文字は使わず、線のアイコン（`layout/icons.tsx`）か文字の記号を使います。色だけで意味を示さないこと。
- **文字の大きさ**は `rem` だけで指定します。判定・エラー・保存状態のように読んでほしいものは `text-sm` 以上、`text-xs` は補足だけに使います。
