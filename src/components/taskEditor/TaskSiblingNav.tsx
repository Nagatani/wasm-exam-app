import { useNavigate } from '../../lib/routerContext';
import { GuardedLink } from '../layout/GuardedLink';

/**
 * To the other tasks of the same exam: previous, next, or any from the list.
 * `path` builds the page's own URL for a task (the editor's or the preview's).
 */
export function TaskSiblingNav({
  siblings,
  taskId,
  path,
  beforeNavigate,
  onAdd,
}: {
  siblings: readonly { id: string; title: string }[];
  taskId: string;
  path: (taskId: string) => string;
  beforeNavigate?: () => Promise<boolean>;
  // + 問題を追加, for a teacher who may edit the exam.
  onAdd?: () => void;
}) {
  const navigate = useNavigate();
  const index = siblings.findIndex((t) => t.id === taskId);
  if (index < 0 || (siblings.length < 2 && !onAdd)) return null;
  const previous = siblings[index - 1];
  const next = siblings[index + 1];
  return (
    <nav aria-label="同じ試験の問題" className="flex flex-wrap items-center gap-2 text-sm">
      {previous && (
        <GuardedLink to={path(previous.id)} beforeNavigate={beforeNavigate} className="btn btn--sm" title={previous.title}>
          ← 前の問題
        </GuardedLink>
      )}
      <select
        aria-label="問題を選んで移動"
        className="input input--sm max-w-full"
        value={taskId}
        onChange={(e) => {
          const to = path(e.target.value);
          void (beforeNavigate?.() ?? Promise.resolve(true)).then((ok) => {
            if (ok) navigate(to);
          });
        }}
      >
        {siblings.map((t, i) => (
          <option key={t.id} value={t.id}>
            {i + 1}. {t.title}
          </option>
        ))}
      </select>
      {next && (
        <GuardedLink to={path(next.id)} beforeNavigate={beforeNavigate} className="btn btn--sm" title={next.title}>
          次の問題 →
        </GuardedLink>
      )}
      {onAdd && (
        <button type="button" className="btn btn--sm" onClick={onAdd}>
          + 問題を追加
        </button>
      )}
    </nav>
  );
}
