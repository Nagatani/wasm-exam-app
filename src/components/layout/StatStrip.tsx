export interface StatItem {
  label: string;
  value: string;
  sub?: string;
  // Color the figure only when it signals something (a problem, a success).
  tone?: 'success' | 'warning' | 'danger' | 'accent';
}

/**
 * A row of key figures in one box (dashboards, results, practice stats),
 * wrapping into more rows on narrow screens.
 */
export function StatStrip({
  items,
  label,
  compact = false,
}: {
  items: StatItem[];
  label: string;
  // Two figures per row whatever the width (a side column).
  compact?: boolean;
}) {
  return (
    <dl aria-label={label} className={`stat-strip${compact ? ' stat-strip--compact' : ''}`}>
      {items.map((item) => (
        <div key={item.label} className="stat-strip__item">
          <dt className="stat-strip__label">{item.label}</dt>
          <dd className="stat-strip__value" data-tone={item.tone}>
            {item.value}
          </dd>
          {item.sub && <dd className="stat-strip__sub">{item.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}
