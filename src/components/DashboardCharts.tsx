import { Link } from '../lib/router';

export type KpiAccent = 'cyan' | 'green' | 'yellow' | 'purple' | 'orange';

const ACCENT_BORDER: Record<KpiAccent, string> = {
  cyan: 'border-l-accent',
  green: 'border-l-success',
  yellow: 'border-l-caution',
  purple: 'border-l-highlight',
  orange: 'border-l-warning',
};

const ACCENT_TEXT: Record<KpiAccent, string> = {
  cyan: 'text-accent',
  green: 'text-success',
  yellow: 'text-caution',
  purple: 'text-highlight',
  orange: 'text-warning',
};

export function KpiCard({
  label,
  value,
  sub,
  accent = 'cyan',
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: KpiAccent;
}) {
  return (
    <div
      className={`card border-l-4 ${ACCENT_BORDER[accent]}`}
    >
      <p className="text-xs font-bold text-muted">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${ACCENT_TEXT[accent]}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-muted">{sub}</p>}
    </div>
  );
}

export function ProgressBar({
  value,
  label,
  colorClass = 'bg-success',
  size = 'md',
}: {
  value: number;
  label: string;
  colorClass?: string;
  size?: 'sm' | 'md';
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={`w-full overflow-hidden rounded-full bg-base ${size === 'sm' ? 'h-1.5' : 'h-2.5'}`}
    >
      <div
        className={`h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none ${colorClass}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export interface ScoreChartItem {
  id: string;
  label: string;
  primaryValue: number | null; // 0..100
  primaryLabel: string;
  secondaryValue?: number | null; // 0..100
  secondaryLabel?: string;
  href?: string;
  statusBadge?: string;
}

function truncateLabel(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}

/**
 * Accessible SVG bar chart for exam score / submission rates per course.
 * Includes a semantic data table inside a disclosure for assistive tech and
 * exact numeric inspection, plus clickable links to each exam's detail/result.
 */
export function ScoreBarChart({
  caption,
  items,
  primarySeriesName,
  secondarySeriesName,
  emptyMessage,
}: {
  caption: string;
  items: ScoreChartItem[];
  primarySeriesName: string;
  secondarySeriesName?: string;
  emptyMessage: string;
}) {
  if (items.length === 0) {
    return <p className="py-6 text-center text-sm text-muted">{emptyMessage}</p>;
  }

  const hasSecondary = Boolean(secondarySeriesName);
  const validPrimary = items
    .map((it) => it.primaryValue)
    .filter((v): v is number => v !== null);
  const overallAvg =
    validPrimary.length >= 2
      ? Math.round((validPrimary.reduce((a, b) => a + b, 0) / validPrimary.length) * 10) / 10
      : null;

  const padLeft = 40;
  const padRight = 16;
  const padTop = 22;
  const padBottom = 42;
  const plotHeight = 140;
  const groupWidth = hasSecondary ? 76 : 64;
  const svgWidth = Math.max(320, padLeft + padRight + items.length * groupWidth);
  const svgHeight = padTop + plotHeight + padBottom;
  const yFor = (pct: number) => padTop + plotHeight - (Math.max(0, Math.min(100, pct)) / 100) * plotHeight;

  const summaryText = items
    .map((it) =>
      hasSecondary && it.secondaryLabel
        ? `${it.label}: ${primarySeriesName} ${it.primaryLabel} / ${secondarySeriesName} ${it.secondaryLabel}`
        : `${it.label}: ${primarySeriesName} ${it.primaryLabel}`,
    )
    .join('、');

  return (
    <figure className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <figcaption className="font-bold text-muted">{caption}</figcaption>
        <div className="flex flex-wrap items-center gap-3 text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm bg-accent" />
            {primarySeriesName}
          </span>
          {hasSecondary && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm bg-highlight" />
              {secondarySeriesName}
            </span>
          )}
          {overallAvg !== null && (
            <span className="inline-flex items-center gap-1.5 font-semibold text-caution">
              <span
                aria-hidden="true"
                className="inline-block w-3 border-t-2 border-dashed border-caution"
              />
              平均 {overallAvg}%
            </span>
          )}
        </div>
      </div>

      <div className="well overflow-x-auto p-2">
        <svg
          role="img"
          aria-label={`${caption}。${summaryText}`}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="block h-auto min-w-full"
          style={{ width: `${svgWidth}px`, maxWidth: '100%' }}
        >
          {[0, 25, 50, 75, 100].map((tick) => {
            const y = yFor(tick);
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={svgWidth - padRight}
                  y2={y}
                  stroke="var(--color-border)"
                  strokeWidth={tick === 0 ? 1.2 : 0.8}
                  strokeDasharray={tick === 0 ? undefined : '3 3'}
                />
                <text
                  x={padLeft - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize="10"
                  fill="var(--color-text-muted)"
                >
                  {tick}%
                </text>
              </g>
            );
          })}

          {items.map((item, idx) => {
            const gx = padLeft + idx * groupWidth;
            const centerX = gx + groupWidth / 2;
            const barWidth = hasSecondary ? 20 : 28;
            const gap = 4;
            const pX = hasSecondary ? centerX - barWidth - gap / 2 : centerX - barWidth / 2;
            const sX = centerX + gap / 2;

            const pVal = item.primaryValue;
            const sVal = item.secondaryValue ?? null;

            return (
              <g key={item.id}>
                {pVal !== null ? (
                  <>
                    <rect
                      x={pX}
                      y={yFor(pVal)}
                      width={barWidth}
                      height={Math.max(2, padTop + plotHeight - yFor(pVal))}
                      rx={3}
                      fill="var(--color-accent)"
                    >
                      <title>{`${item.label} — ${primarySeriesName}: ${item.primaryLabel}`}</title>
                    </rect>
                    <text
                      x={pX + barWidth / 2}
                      y={Math.max(12, yFor(pVal) - 4)}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="700"
                      fill="var(--color-text)"
                    >
                      {Math.round(pVal)}%
                    </text>
                  </>
                ) : (
                  <text
                    x={pX + barWidth / 2}
                    y={padTop + plotHeight - 6}
                    textAnchor="middle"
                    fontSize="10"
                    fill="var(--color-text-muted)"
                  >
                    —
                  </text>
                )}

                {hasSecondary && sVal !== null && (
                  <>
                    <rect
                      x={sX}
                      y={yFor(sVal)}
                      width={barWidth}
                      height={Math.max(2, padTop + plotHeight - yFor(sVal))}
                      rx={3}
                      fill="var(--color-highlight)"
                      fillOpacity={0.85}
                    >
                      <title>{`${item.label} — ${secondarySeriesName}: ${item.secondaryLabel ?? `${Math.round(sVal)}%`}`}</title>
                    </rect>
                    <text
                      x={sX + barWidth / 2}
                      y={Math.max(12, yFor(sVal) - 4)}
                      textAnchor="middle"
                      fontSize="10"
                      fill="var(--color-text-muted)"
                    >
                      {Math.round(sVal)}%
                    </text>
                  </>
                )}

                <text
                  x={centerX}
                  y={padTop + plotHeight + 16}
                  textAnchor="middle"
                  fontSize="11"
                  fill="var(--color-text)"
                >
                  <title>{item.label}</title>
                  {truncateLabel(item.label, 7)}
                </text>
                {item.statusBadge && (
                  <text
                    x={centerX}
                    y={padTop + plotHeight + 31}
                    textAnchor="middle"
                    fontSize="9.5"
                    fill="var(--color-text-muted)"
                  >
                    {item.statusBadge}
                  </text>
                )}
              </g>
            );
          })}

          {overallAvg !== null && (
            <line
              x1={padLeft}
              y1={yFor(overallAvg)}
              x2={svgWidth - padRight}
              y2={yFor(overallAvg)}
              stroke="var(--color-caution)"
              strokeWidth={1.5}
              strokeDasharray="5 3"
            />
          )}
        </svg>
      </div>

      {/* Semantic data table alternative for screen readers & exact value inspection */}
      <details className="text-xs">
        <summary className="cursor-pointer font-semibold text-accent hover:underline">
          数値テーブルを表示（{items.length}件）
        </summary>
        <div className="mt-2 overflow-x-auto rounded border border-default">
          <table className="w-full text-left text-xs">
            <caption className="sr-only">{caption}</caption>
            <thead className="bg-base text-muted">
              <tr>
                <th scope="col" className="px-2.5 py-1.5">試験</th>
                <th scope="col" className="px-2.5 py-1.5">{primarySeriesName}</th>
                {hasSecondary && (
                  <th scope="col" className="px-2.5 py-1.5">{secondarySeriesName}</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((item) => (
                <tr key={item.id}>
                  <th scope="row" className="px-2.5 py-1.5 font-normal">
                    {item.href ? (
                      <Link to={item.href} className="link font-semibold">
                        {item.label}
                      </Link>
                    ) : (
                      item.label
                    )}
                  </th>
                  <td className="px-2.5 py-1.5 tabular-nums">{item.primaryLabel}</td>
                  {hasSecondary && (
                    <td className="px-2.5 py-1.5 tabular-nums">{item.secondaryLabel ?? '—'}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
