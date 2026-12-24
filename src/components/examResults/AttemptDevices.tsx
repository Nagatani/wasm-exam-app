import { formatDateTime, formatTime } from '../../lib/datetime';
import { describeUserAgent } from '../../lib/userAgent';
import type { StudentResultRow } from '../../types/exam';

/** 受験した端末: from which browsers and addresses a student took the exam. */
export function AttemptDevices({ student }: { student: StudentResultRow }) {
  if (student.devices.length === 0) return null;
  const several = new Set(student.devices.map((d) => d.attemptNumber)).size > 1;
  return (
    <section aria-label={`${student.displayName}の受験した端末`} className="mb-4">
      <p className="field-label field-label--sm">受験した端末</p>
      <ul className="space-y-1 text-xs">
        {student.devices.map((d) => (
          <li key={`${d.attemptNumber}-${d.device}-${d.ip}`} className="flex flex-wrap gap-x-3">
            {several && <span className="text-muted">{d.attemptNumber}回目</span>}
            <span className="font-bold">端末{d.device}</span>
            <span title={d.userAgent}>{describeUserAgent(d.userAgent)}</span>
            <span className="tabular-nums">{d.ip || 'IP アドレスは記録なし'}</span>
            <span className="tabular-nums text-muted">
              {formatDateTime(d.firstSeenAt)}〜{formatTime(d.lastSeenAt)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
