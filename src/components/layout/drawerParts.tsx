import type { ComponentType } from 'react';
import { useLocation } from '../../lib/routerContext';
import { isNavLinkActive } from '../../lib/routerMatch';
import type { UserProfile } from '../../types/user';
import { ThemePicker } from '../ThemePicker';
import { GuardedLink } from './GuardedLink';
import {
  BellIcon,
  ChartIcon,
  CodeIcon,
  ExamIcon,
  ExportIcon,
  HelpIcon,
  HomeIcon,
  ImportIcon,
  KeyIcon,
  PeopleIcon,
  PracticeIcon,
  SettingsIcon,
  ShieldIcon,
  SignOutIcon,
} from './icons';
import { initialOf, roleLabel, type NavIconName, type NavItem } from './navigation';

/** Pieces of UserDrawer, the app's menu. */

const ICONS: Record<NavIconName, ComponentType> = {
  home: HomeIcon,
  bell: BellIcon,
  code: CodeIcon,
  people: PeopleIcon,
  shield: ShieldIcon,
  settings: SettingsIcon,
  key: KeyIcon,
  exam: ExamIcon,
  practice: PracticeIcon,
  chart: ChartIcon,
  help: HelpIcon,
  import: ImportIcon,
  export: ExportIcon,
};

export function NavLinks({
  items,
  label,
  counts = {},
  onNavigate,
  beforeNavigate,
}: {
  items: NavItem[];
  label: string;
  // Things waiting there, by the item's `to`; 0 shows nothing.
  counts?: Record<string, number>;
  onNavigate: () => void;
  beforeNavigate?: () => Promise<boolean>;
}) {
  const { pathname } = useLocation();
  // Only the most specific match is current: on /settings/password that's
  // パスワードを変更, not also 設定.
  const currentTo = items
    .filter((item) => isNavLinkActive(item.to, pathname, item.end ?? false))
    .reduce<string | null>((best, item) => (best && best.length >= item.to.length ? best : item.to), null);
  return (
    <nav aria-label={label}>
      <ul className="nav-list">
        {items.map((item) => {
          const Icon = ICONS[item.icon];
          return (
            <li key={item.to}>
              <GuardedLink
                to={item.to}
                current={item.to === currentTo}
                beforeNavigate={beforeNavigate}
                onNavigate={onNavigate}
                className="nav-list__link"
              >
                <Icon />
                {item.label}
                {counts[item.to] ? (
                  <span className="nav-list__count" aria-label={`未処理の申請 ${counts[item.to]}件`}>
                    {counts[item.to]}
                  </span>
                ) : null}
              </GuardedLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function AccountSummary({ profile }: { profile: UserProfile }) {
  return (
    <div className="flex items-center gap-3">
      <span className="avatar avatar--lg" aria-hidden="true">
        {initialOf(profile)}
      </span>
      <div className="min-w-0">
        <p className="truncate font-bold text-default">{profile.displayName}</p>
        <p className="truncate text-xs text-muted">
          {profile.studentNumber} ・ {roleLabel(profile)}
        </p>
      </div>
    </div>
  );
}

export function ThemeRow() {
  return (
    <div className="drawer__row">
      <ThemePicker />
    </div>
  );
}

export function LogoutButton({ onClick, error }: { onClick: () => void; error: string | null }) {
  return (
    <>
      <button type="button" onClick={onClick} className="btn btn--sunken btn--block">
        <span className="inline-flex items-center gap-2">
          <SignOutIcon />
          ログアウト
        </span>
      </button>
      {error && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      )}
    </>
  );
}
