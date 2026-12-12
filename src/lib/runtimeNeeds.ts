import type { Language } from '../types/exam';

// The two browser runtimes that need a heavy download before the first run
// (C: clang ~106MB, Python: Pyodide ~10MB). JS/TS run without warm-up and Java
// runs on the judge.
export type HeavyRuntime = 'C' | 'PYTHON';

interface ExamLike {
  languages: Language[];
  closed: boolean;
  notYetOpen: boolean;
  canStart: boolean;
}

interface PracticeLike {
  languages: Language[];
}

/**
 * Heavy runtimes the student can still need from their dashboard: exams that
 * are open (startable or resumable) or not yet open, plus every practice set.
 * A class that only uses Python/JS must not make 100 browsers each download
 * clang, so the dashboard prewarms only these.
 */
export function neededHeavyRuntimes(
  exams: readonly ExamLike[],
  practices: readonly PracticeLike[],
): HeavyRuntime[] {
  const langs = new Set<Language>();
  for (const e of exams) {
    if (e.closed || !(e.canStart || e.notYetOpen)) continue;
    e.languages.forEach((l) => langs.add(l));
  }
  for (const p of practices) p.languages.forEach((l) => langs.add(l));
  return (['C', 'PYTHON'] as const).filter((l) => langs.has(l));
}
