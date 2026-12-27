/**
 * The app shell's destinations, in one place: the role's pages and the
 * account links, both shown in UserDrawer (the avatar's menu). Add a
 * destination here rather than as a header button. Icons are named, not imported, so this
 * module exports no components (Fast Refresh).
 */

import type { UserProfile } from '../../types/user';

export type Role = UserProfile['role'];

export type NavIconName =
  | 'home'
  | 'bell'
  | 'code'
  | 'people'
  | 'shield'
  | 'settings'
  | 'key'
  | 'exam'
  | 'practice'
  | 'chart'
  | 'help'
  | 'import'
  | 'export';

export interface NavItem {
  to: string;
  label: string;
  icon: NavIconName;
  // Exact match only — otherwise "/teacher" would be current on every
  // /teacher/... page too.
  end?: boolean;
}

const ROLE_LABEL: Record<Role, string> = {
  STUDENT: '学生',
  TEACHER: '教員',
};

const MAIN_NAV: Record<Role, NavItem[]> = {
  TEACHER: [
    { to: '/teacher', label: 'ダッシュボード', icon: 'home', end: true },
    { to: '/teacher/exams', label: '試験・演習', icon: 'exam' },
    { to: '/teacher/exams/import', label: 'インポート', icon: 'import' },
    { to: '/teacher/exams/export', label: 'エクスポート', icon: 'export' },
    { to: '/teacher/class-status', label: 'クラスの状況', icon: 'chart' },
    { to: '/teacher/courses', label: 'クラス管理', icon: 'people' },
    { to: '/teacher/announcements', label: 'お知らせ', icon: 'bell' },
    { to: '/playground', label: '自由に試す', icon: 'code' },
    { to: '/teacher/help', label: 'ヘルプ', icon: 'help' },
    { to: '/teacher/admin', label: '管理者メニュー', icon: 'shield' },
  ],
  STUDENT: [
    { to: '/student', label: 'ダッシュボード', icon: 'home', end: true },
    { to: '/student/exams', label: '試験', icon: 'exam' },
    { to: '/student/practice', label: '演習', icon: 'practice' },
    { to: '/student/records', label: '成績・受験記録', icon: 'chart' },
    { to: '/student/announcements', label: 'お知らせ', icon: 'bell' },
    { to: '/playground', label: '自由に試す', icon: 'code' },
  ],
};

// After お知らせ, for a TA only (UserProfile.isAssistant).
const ASSIST_NAV: NavItem = { to: '/student/assist', label: '担当クラス（TA）', icon: 'people' };

export function mainNav(profile: UserProfile): NavItem[] {
  const items = MAIN_NAV[profile.role];
  return profile.role === 'STUDENT' && profile.isAssistant ? [...items.slice(0, 5), ASSIST_NAV, ...items.slice(5)] : items;
}

export const ACCOUNT_NAV: NavItem[] = [
  { to: '/settings', label: '設定', icon: 'settings' },
  { to: '/settings/password', label: 'パスワードを変更', icon: 'key' },
];

export function homePath(role: Role): string {
  return role === 'TEACHER' ? '/teacher' : '/student';
}

// The first crumb of every breadcrumb trail.
export function homeCrumb(role: Role): { label: string; to: string } {
  return { label: 'ダッシュボード', to: homePath(role) };
}

export function initialOf(profile: UserProfile): string {
  return profile.displayName.slice(0, 1).toUpperCase() || '?';
}

export function roleLabel(profile: UserProfile): string {
  return profile.role === 'TEACHER' && profile.isAdmin ? '教員・管理者' : ROLE_LABEL[profile.role];
}
