import { useEffect, useMemo, type MouseEvent } from 'react';
import { Navigate } from '../lib/router';
import { useLocation, useNavigate, useParams } from '../lib/routerContext';
import { MarkdownBody } from '../components/MarkdownBody';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { SideNavLayout } from '../components/layout/SideNavLayout';
import { homeCrumb } from '../components/layout/navigation';
import { parseMarkdown } from '../lib/markdown';
import { HELP_BASE_PATH, HELP_DOCS, helpDocPath, helpToc, prepareHelpMarkdown } from '../lib/helpDocs';
import lecturePreparation from '../../docs/lecture-preparation.md?raw';
import teacherGuide from '../../docs/teacher-guide.md?raw';
import languages from '../../docs/languages.md?raw';
import dataImport from '../../docs/data-import.md?raw';
import examJson from '../../docs/exam-json.md?raw';

// ヘルプ (/teacher/help[/:doc]): the teacher documents of docs/, bundled
// with this page (it is lazily loaded) and adapted by lib/helpDocs. The
// files in docs/ stay the one source; edit those, not a copy here.

const SOURCES: Record<string, string> = {
  'lecture-preparation': lecturePreparation,
  'teacher-guide': teacherGuide,
  languages,
  'data-import': dataImport,
  'exam-json': examJson,
};

const IMAGES = import.meta.glob<string>('../../docs/images/*.png', {
  query: '?url',
  import: 'default',
  eager: true,
});

function imageUrl(name: string): string | undefined {
  return IMAGES[`../../docs/images/${name}`];
}

export function HelpPage() {
  const { doc: docId } = useParams<{ doc?: string }>();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const doc = HELP_DOCS.find((d) => d.id === docId) ?? null;

  const markdown = useMemo(
    () => (doc ? prepareHelpMarkdown(SOURCES[doc.id] ?? '', doc.id, imageUrl) : ''),
    [doc],
  );
  const toc = useMemo(() => helpToc(parseMarkdown(markdown)), [markdown]);

  // Scroll to the heading a `#…` names, once the document is on the page.
  useEffect(() => {
    if (!hash) return;
    let id = hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // A malformed escape: look the raw text up.
    }
    document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, [hash, markdown]);

  // /teacher/help (and an unknown document) opens the first document.
  if (!doc) return <Navigate to={helpDocPath(HELP_DOCS[0]!.id)} replace />;

  // Links between the documents stay in the app (the renderer draws plain
  // anchors, which would reload the page).
  function handleClick(e: MouseEvent<HTMLElement>) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const anchor = (e.target as HTMLElement).closest('a');
    const href = anchor?.getAttribute('href');
    if (!href || !href.startsWith(`${HELP_BASE_PATH}/`)) return;
    e.preventDefault();
    navigate(href);
  }

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[homeCrumb('TEACHER'), { label: 'ヘルプ', to: HELP_BASE_PATH }, { label: doc.title }]}
      />
      <main id="main-content" tabIndex={-1} className="max-w-6xl outline-none">
        <PageHeader title={doc.title} description={doc.description} />
        <SideNavLayout
          label="ヘルプの項目"
          groups={[
            {
              items: HELP_DOCS.map((d) => ({ to: helpDocPath(d.id), label: d.title, end: true })),
            },
          ]}
        >
          {toc.length > 1 && (
            <nav aria-label="目次" className="well mb-4 p-3 text-sm">
              <p className="mb-1 text-xs font-bold text-muted">目次</p>
              <ul className="grid gap-x-6 gap-y-1 md:grid-cols-2">
                {toc.map((entry) => (
                  <li key={entry.id}>
                    <a
                      href={helpDocPath(doc.id, `#${entry.id}`)}
                      onClick={handleClick}
                      className="link"
                    >
                      {entry.text}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <article className="markdown-body help-doc" onClick={handleClick}>
            <MarkdownBody headingIds>{markdown}</MarkdownBody>
          </article>
        </SideNavLayout>
      </main>
    </div>
  );
}
