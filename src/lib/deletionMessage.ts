import type { CourseDetail } from '../types/course';
import type { DeletionImpact } from '../types/exam';

/**
 * The confirmation for deleting an exam or task. `impact` is null while the
 * counts are loading, or 'unknown' when they couldn't be fetched.
 */
export function deletionMessage(title: string, impact: DeletionImpact | 'unknown' | null): string {
  const what = `「${title}」を削除します。`;
  const ask = 'この操作は取り消せません。よろしいですか？';
  if (impact === null) return `${what}生徒の提出の有無を確認しています… ${ask}`;
  if (impact === 'unknown') {
    return `${what}生徒の提出があるかどうかを確認できませんでした。提出がある場合は、判定・得点とともに削除されます。${ask}`;
  }
  if (impact.students === 0) return `${what}生徒の提出はありません。${ask}`;
  return `${what}生徒 ${impact.students} 人の解答と、提出 ${impact.submissions} 件（判定・得点を含む）も一緒に削除されます。${ask}`;
}

/**
 * The confirmation for deleting a course. Its exams stay but lose their
 * course, and an exam without one is open to every student.
 */
export function courseDeletable(course: Pick<CourseDetail, 'exams'> | null): boolean {
  return course !== null && course.exams.every((e) => e.status !== 'PUBLISHED' && !e.hasRecords);
}

export function courseDeletionMessage(course: Pick<CourseDetail, 'name' | 'exams'> | null): string {
  if (!course) return '';
  const published = course.exams.filter((e) => e.status === 'PUBLISHED').length;
  if (published > 0) {
    return `「${course.name}」には公開中の試験・演習が ${published} 件あるため、削除できません（削除すると全生徒に公開されてしまいます）。先に非公開にするか、終わったクラスならアーカイブしてください。`;
  }
  const used = course.exams.filter((e) => e.hasRecords).length;
  if (used > 0) {
    return `「${course.name}」には受験や提出の記録がある試験・演習が ${used} 件あるため、削除できません（成績の対象の生徒が分からなくなります）。終わったクラスはアーカイブしてください。`;
  }
  return `「${course.name}」を削除します。受講者の登録とクラス宛てのお知らせは削除され、試験・演習 ${course.exams.length} 件はクラスの指定が外れて残ります。よろしいですか？`;
}
