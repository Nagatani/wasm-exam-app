import { sql, type Db } from './db.ts';
import type { AuditLog, User } from './dbTypes.ts';

// 操作履歴: an append-only record of what teachers did to grades, exams and
// accounts. Written in the same transaction as the change itself, so neither
// exists without the other. Nothing changes a row afterwards except erasing a
// person's name (lib/anonymize.ts). Never put a password, code or answer in `detail`.

const AUDIT_ACTIONS = {
  RESULTS_RESET: '差し戻し',
  TIME_EXTENSION: '時間延長',
  EXTRA_ATTEMPTS: '受験回数の追加',
  LATE_ACCESS: '個別の受付終了',
  EXAM_NOTICE: '受験中の連絡',
  REGRADE: '再採点',
  SIGNAL_REVIEW: '気になる点の確認',
  CODE_CLAIM: '未保存コードの申告',
  EXAM_STATUS: '公開状態の変更',
  RESULTS_RELEASE: '結果の公開',
  EXAM_DELETED: '試験の削除',
  TASK_DELETED: '問題の削除',
  EXAM_CREATOR: '作成者の変更',
  EDITORS: '共同担当者の変更',
  TEACHER_PROMOTED: '教員への昇格',
  TEACHER_DEMOTED: '教員から外す',
  ADMIN_CHANGED: '管理者の変更',
  ACCOUNT_DISABLED: 'アカウントの無効化',
  ACCOUNT_ENABLED: 'アカウントの有効化',
  ACCOUNT_ANONYMIZED: '個人情報の消去',
  PASSWORD_REISSUED: 'パスワード再発行',
  NAME_CHANGED: '氏名の変更',
  COURSE_ARCHIVE: 'クラスのアーカイブ',
  COURSE_DELETED: 'クラスの削除',
  TASK_CHANGED: '問題の変更',
  EXAM_SETTINGS: '試験の設定の変更',
  COURSE_UNENROLL: '履修の解除',
  COURSE_ASSISTANT: 'TA の追加・解除',
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

/** Who did it: `req.user`; a CLI command has no id. */
export type Actor = Pick<User, 'studentNumber' | 'displayName'> & { id: string | null };

export const CLI_ACTOR: Actor = { id: null, studentNumber: 'CLI', displayName: 'サーバーの管理コマンド' };

export interface AuditEntry {
  action: AuditAction;
  // The exam's title is copied in: record before deleting it.
  examId?: string;
  // The account it was done to; its number and name are copied in.
  userId?: string;
  detail?: string;
}

export async function recordAudit(db: Db, actor: Actor, entry: AuditEntry): Promise<void> {
  await db`
    INSERT INTO audit_logs ("actorId", "actorLabel", action, "examId", "examTitle", subject, detail)
    VALUES (
      ${actor.id}, ${`${actor.studentNumber} ${actor.displayName}`}, ${entry.action}, ${entry.examId ?? null},
      (SELECT title FROM exams WHERE id = ${entry.examId ?? null}),
      (SELECT "studentNumber" || ' ' || "displayName" FROM users WHERE id = ${entry.userId ?? null}),
      ${entry.detail ?? ''})`;
}

const AUDIT_PAGE_SIZE = 100;

/** The newest first; `q` matches the names and the detail. */
export async function listAuditLogs(filter: { examId?: string; q?: string; offset?: number }) {
  const { examId, q = '', offset = 0 } = filter;
  const rows = await sql<AuditLog[]>`
    SELECT * FROM audit_logs
    WHERE TRUE
      ${examId ? sql`AND "examId" = ${examId}` : sql``}
      ${q ? sql`AND strpos(lower(concat_ws(' ', "actorLabel", subject, "examTitle", detail)), lower(${q})) > 0` : sql``}
    ORDER BY at DESC, id LIMIT ${AUDIT_PAGE_SIZE + 1} OFFSET ${offset}`;
  return {
    logs: rows.slice(0, AUDIT_PAGE_SIZE).map(({ actorId: _actorId, action, ...log }) => ({
      ...log,
      action,
      actionLabel: AUDIT_ACTIONS[action as AuditAction] ?? action,
    })),
    hasMore: rows.length > AUDIT_PAGE_SIZE,
  };
}
