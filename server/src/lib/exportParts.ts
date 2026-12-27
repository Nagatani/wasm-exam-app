import { IMPORT_PARTS, type ExportPart, type ImportPart } from '../../../shared/exportParts.js';
import type { PortableExam, PortableTask } from './taskPortable.ts';

// Leaving items out of an export (shared/exportParts.js): what is left out gets
// the value a file without it has, so the file stays an ordinary one. `images`
// isn't here: they are beside the exams in the file (lib/examBundle.ts).

const EXAM_WITHOUT: Partial<Record<ExportPart, Partial<PortableExam['exam']>>> = {
  course: { course: null },
  schedule: { opensAt: null, closesAt: null, dueAt: null },
  startCode: { startCode: null },
  release: { status: 'DRAFT', scoresHeld: false, resultsReleased: false, solutionsReleased: false },
  options: { editorCompletion: true, practiceDuringExam: false, shuffleTasks: false, isTrial: false },
};

const TASK_WITHOUT: Record<ImportPart, (task: PortableTask) => Partial<PortableTask>> = {
  hiddenTests: (t) => ({ testCases: t.testCases.filter((tc) => tc.isSample) }),
  solutions: () => ({ solutions: [] }),
  wrongAnswers: () => ({ wrongAnswers: [] }),
  explanations: () => ({ explanationMarkdown: '', solutionAfterSolved: false }),
  objectives: () => ({ objectiveIndex: null }),
  aiHints: () => ({ aiHintEnabled: false, aiHintMaxStage: 2 }),
  bank: () => ({ tags: [], isPublic: false }),
};

export function withoutParts({ exam, objectives, tasks }: PortableExam, left: readonly ExportPart[]): PortableExam {
  const ofTasks = IMPORT_PARTS.filter((part) => left.includes(part));
  return {
    exam: Object.assign({ ...exam }, ...left.map((part) => EXAM_WITHOUT[part])),
    objectives: left.includes('objectives') ? [] : objectives,
    tasks: tasks.map((t) => Object.assign({ ...t }, ...ofTasks.map((part) => TASK_WITHOUT[part](t)))),
  };
}

/** The parts of which there is something in it. */
export function partsIn({ objectives, tasks }: PortableExam): ImportPart[] {
  const differs = (a: unknown, b: unknown) => (Array.isArray(a) && Array.isArray(b) ? a.length !== b.length : a !== b);
  return IMPORT_PARTS.filter(
    (part) =>
      (part === 'objectives' && objectives.length > 0) ||
      tasks.some((t) => Object.entries(TASK_WITHOUT[part](t)).some(([key, value]) => differs(t[key as keyof PortableTask], value))),
  );
}
