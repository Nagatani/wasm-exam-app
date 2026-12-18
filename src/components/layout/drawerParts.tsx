import type { ComponentType } from 'react';
import { useLocation } from '../../lib/routerContext';
import { isNavLinkActive } from '../../lib/routerMatch';
import type { UserProfile } from '../../types/user';
import { ThemeToggle } from '../ThemeToggle';
import { GuardedLink } from './GuardedLink';
import {
  BellIcon,
  ChartIcon,
  CodeIcon,
  ExamIcon,
  HelpIcon,
  HomeIcon,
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
};

export function NavLinks({
  items,
  label,
  onNavigate,
  beforeNavigate,
}: {
  items: NavItem[];
  label: string;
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
      <span>表示テーマ</span>
      <ThemeToggle />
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
