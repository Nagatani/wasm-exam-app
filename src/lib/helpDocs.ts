// ヘルプ (/teacher/help): the teacher documents in docs/ shown inside the app
// (HelpPage). The Markdown files stay the single source — GitHub renders
// them as they are — and this module adapts them for the app's renderer
// (lib/markdown), which only accepts http(s) and root-relative URLs: links to
// another shown document become /teacher/help/<id>, links to the rest (the
// operations / development docs) become plain text, images point at their
// bundled URLs, and heading ids follow GitHub's anchors so `#…` links from
// the documents keep working. Pure, so the rules are unit-tested.

import type { BlockNode, InlineNode } from './markdown';

export interface HelpDoc {
  id: string;
  /** The file in docs/. */
  file: string;
  title: string;
  description: string;
}

export const HELP_BASE_PATH = '/teacher/help';

/** The documents shown in the app, in menu order. */
export const HELP_DOCS: readonly HelpDoc[] = [
  {
    id: 'lecture-preparation',
    file: 'lecture-preparation.md',
    title: '講義の準備と進め方',
    description: '学期初めの準備から作問、講義当日の対応、終了後の成績処理までの流れとチェックリスト',
  },
  {
    id: 'teacher-guide',
    file: 'teacher-guide.md',
    title: '教員向けガイド',
    description: '各画面の機能と操作の説明',
  },
  {
    id: 'languages',
    file: 'languages.md',
    title: '対応言語と採点のルール',
    description: '言語ごとの入出力の書き方・制限と、判定・得点のルール',
  },
  {
    id: 'data-import',
    file: 'data-import.md',
    title: 'ほかのシステムからのデータ取り込み',
    description: 'ほかのシステムの問題・名簿を移す手順と、変換プログラムの例',
  },
  {
    id: 'exam-json',
    file: 'exam-json.md',
    title: '試験・演習の JSON 形式',
    description: 'インポート・エクスポートで使うファイルの項目の定義と API',
  },
];

export function helpDocPath(id: string, hash = ''): string {
  return `${HELP_BASE_PATH}/${id}${hash}`;
}

/**
 * GitHub's heading anchor: lowercased, punctuation removed (letters of any
 * script, digits, `-` and `_` stay), spaces become `-`.
 */
export function githubSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-');
}

/** Slugs for one document's headings, numbering repeats like GitHub (-1, -2). */
export class HeadingSlugger {
  private readonly seen = new Map<string, number>();

  slug(text: string): string {
    const base = githubSlug(text);
    const count = this.seen.get(base) ?? 0;
    this.seen.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  }
}

const LINK = /(!?)\[([^\]]*)\]\(([^)\s]+)\)/g;

/**
 * The document's Markdown made ready for the app: the leading `# title` is
 * dropped (the page shows the title), links and images rewritten (see the
 * module comment), and `- [ ]` checklist items drawn as ☐. Fenced code
 * blocks are left alone.
 */
export function prepareHelpMarkdown(
  source: string,
  docId: string,
  imageUrl: (name: string) => string | undefined,
): string {
  const shown = new Map(HELP_DOCS.map((d) => [d.file, d.id]));
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let inFence = false;
  let droppedTitle = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    if (!droppedTitle && /^# /.test(line)) {
      droppedTitle = true;
      continue;
    }
    const rewritten = line
      .replace(/^(\s*[-*]) \[( |x)\] /, (_m, bullet: string, mark: string) => `${bullet} ${mark === 'x' ? '☑' : '☐'} `)
      .replace(LINK, (whole, bang: string, text: string, url: string) =>
        rewriteLink(whole, bang === '!', text, url, docId, shown, imageUrl),
      );
    out.push(rewritten);
  }
  return out.join('\n').replace(/^\n+/, '');
}

function rewriteLink(
  whole: string,
  isImage: boolean,
  text: string,
  url: string,
  docId: string,
  shown: Map<string, string>,
  imageUrl: (name: string) => string | undefined,
): string {
  if (/^https?:\/\//.test(url)) return whole;
  if (isImage) {
    const name = url.match(/^\.\/images\/([^/#?]+)$/)?.[1];
    const resolved = name ? imageUrl(name) : undefined;
    return resolved ? `![${text}](${resolved})` : text;
  }
  if (url.startsWith('#')) return `[${text}](${helpDocPath(docId, url)})`;
  const doc = url.match(/^\.\/([\w-]+\.md)(#.*)?$/);
  const id = doc ? shown.get(doc[1]!) : undefined;
  if (id) return `[${text}](${helpDocPath(id, doc![2] ?? '')})`;
  // A document not shown in the app (operations, development, source files).
  return text;
}

/** The plain text of inline nodes (a heading's anchor text). */
export function inlineText(nodes: InlineNode[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case 'text':
        case 'code':
          return n.value;
        case 'strong':
        case 'em':
        case 'link':
          return inlineText(n.children);
        case 'math':
          return n.tex;
        default:
          return '';
      }
    })
    .join('');
}

export interface HelpTocEntry {
  text: string;
  id: string;
}

/**
 * The table of contents: the document's `##` headings with the ids
 * MarkdownBody gives them (every heading takes part in the numbering, so the
 * slugger sees them all in order).
 */
export function helpToc(blocks: BlockNode[]): HelpTocEntry[] {
  const slugger = new HeadingSlugger();
  const toc: HelpTocEntry[] = [];
  const walk = (list: BlockNode[]) => {
    for (const b of list) {
      if (b.type === 'heading') {
        const text = inlineText(b.children);
        const id = slugger.slug(text);
        if (b.depth === 2) toc.push({ text, id });
      } else if (b.type === 'blockquote') {
        walk(b.children);
      } else if (b.type === 'list') {
        for (const item of b.items) walk(item.children);
      }
    }
  };
  walk(blocks);
  return toc;
}
