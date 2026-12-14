import type { ExamTeacher } from '../types/exam';

// Shown on an exam (or one of its tasks) the current teacher may only view.
export function ReadOnlyNotice({ createdBy }: { createdBy?: ExamTeacher }) {
  return (
    <p role="status" className="callout callout--warning mb-4 px-3 py-2 text-sm">
      <span className="font-bold text-warning">閲覧のみ</span>
      ：この試験を編集できるのは、作成者
      {createdBy ? `（${createdBy.displayName}）` : ''}・共同担当者・管理者です。編集するには作成者に共同担当者として追加してもらうか、試験を複製してください。
    </p>
  );
}
