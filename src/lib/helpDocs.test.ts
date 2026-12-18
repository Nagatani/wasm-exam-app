import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { githubSlug, HeadingSlugger, HELP_DOCS, helpToc, inlineText, prepareHelpMarkdown } from './helpDocs.ts';
import { parseMarkdown, type BlockNode } from './markdown.ts';

const DOCS_DIR = path.resolve(import.meta.dirname, '../../docs');
const noImages = () => undefined;

describe('githubSlug / HeadingSlugger', () => {
  it("follows GitHub's anchors for Japanese headings", () => {
    assert.equal(githubSlug('1. 試験を作る'), '1-試験を作る');
    assert.equal(githubSlug('結果の公開'), '結果の公開');
    assert.equal(githubSlug('Step 1：学期初めの準備（クラスと生徒アカウント）'), 'step-1学期初めの準備クラスと生徒アカウント');
    assert.equal(githubSlug('追加受験・時間延長'), '追加受験時間延長');
  });

  it('numbers repeated headings', () => {
    const s = new HeadingSlugger();
    assert.deepEqual([s.slug('例'), s.slug('例'), s.slug('例')], ['例', '例-1', '例-2']);
  });
});

describe('prepareHelpMarkdown', () => {
  const images = (name: string) => (name === 'a.png' ? '/assets/a-123.png' : undefined);

  it('drops the title and rewrites links between shown documents', () => {
    const md = prepareHelpMarkdown(
      '# 題\n\n[言語](./languages.md#採点のルール) と [ガイド](./teacher-guide.md) と [下](#結果の公開)',
      'lecture-preparation',
      images,
    );
    assert.equal(
      md,
      '[言語](/teacher/help/languages#採点のルール) と [ガイド](/teacher/help/teacher-guide) と [下](/teacher/help/lecture-preparation#結果の公開)',
    );
  });

  it('keeps only the text of links to documents not shown, and keeps web links', () => {
    const md = prepareHelpMarkdown(
      '[運用ガイド](./operations.md#x)・[KaTeX](https://katex.org/)・[設定](../vite.config.ts)',
      'teacher-guide',
      images,
    );
    assert.equal(md, '運用ガイド・[KaTeX](https://katex.org/)・設定');
  });

  it('points images at their bundled URLs', () => {
    assert.equal(prepareHelpMarkdown('![画面](./images/a.png)', 'x', images), '![画面](/assets/a-123.png)');
    assert.equal(prepareHelpMarkdown('![画面](./images/missing.png)', 'x', images), '画面');
  });

  it('draws checklists and leaves code blocks alone', () => {
    const md = prepareHelpMarkdown('- [ ] する\n- [x] した\n```\n[a](./b.md)\n# 見出しではない\n```', 'x', images);
    assert.equal(md, '- ☐ する\n- ☑ した\n```\n[a](./b.md)\n# 見出しではない\n```');
  });
});

describe('helpToc', () => {
  it('lists the ## headings with the ids MarkdownBody gives them', () => {
    const toc = helpToc(parseMarkdown('## 前提\n### 細目\n## **設定**\n## 前提'));
    assert.deepEqual(toc, [
      { text: '前提', id: '前提' },
      { text: '設定', id: '設定' },
      { text: '前提', id: '前提-1' },
    ]);
  });
});

// The real documents: every link inside the help must land on a heading, and
// every screenshot must exist.
describe('the shown documents', () => {
  const ids = new Map<string, Set<string>>();
  for (const doc of HELP_DOCS) {
    const md = prepareHelpMarkdown(fs.readFileSync(path.join(DOCS_DIR, doc.file), 'utf8'), doc.id, (name) =>
      fs.existsSync(path.join(DOCS_DIR, 'images', name)) ? `/img/${name}` : undefined,
    );
    const slugger = new HeadingSlugger();
    const found = new Set<string>();
    const walk = (blocks: BlockNode[]) => {
      for (const b of blocks) {
        if (b.type === 'heading') found.add(slugger.slug(inlineText(b.children)));
        if (b.type === 'blockquote') walk(b.children);
        if (b.type === 'list') b.items.forEach((i) => walk(i.children));
      }
    };
    walk(parseMarkdown(md));
    ids.set(doc.id, found);
  }

  for (const doc of HELP_DOCS) {
    it(`${doc.file}: links and images resolve`, () => {
      const source = fs.readFileSync(path.join(DOCS_DIR, doc.file), 'utf8');
      for (const [, name] of source.matchAll(/!\[[^\]]*\]\(\.\/images\/([^)]+)\)/g)) {
        assert.ok(fs.existsSync(path.join(DOCS_DIR, 'images', name!)), `missing image ${name}`);
      }
      const md = prepareHelpMarkdown(source, doc.id, noImages);
      for (const [, target, anchor] of md.matchAll(/\]\(\/teacher\/help\/([\w-]+)(?:#([^)]+))?\)/g)) {
        assert.ok(ids.has(target!), `unknown document ${target}`);
        if (anchor) assert.ok(ids.get(target!)!.has(anchor), `${doc.file}: no heading #${anchor} in ${target}`);
      }
    });
  }
});

