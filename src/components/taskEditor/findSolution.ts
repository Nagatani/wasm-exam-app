import type { Language, TaskDetail } from '../../types/exam';

// The task's saved reference solution in `language`, or ''.
export function findSolution(task: TaskDetail, language: Language): string {
  return task.solutions.find((s) => s.language === language)?.code ?? '';
}
