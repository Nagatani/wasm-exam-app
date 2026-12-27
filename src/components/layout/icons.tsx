import type { ReactNode } from 'react';

/**
 * The few line icons the app shell uses (16px, stroke = currentColor, so they
 * take the surrounding text color). Drawn here rather than pulled from an
 * icon package: the set is small and fixed.
 */
function Svg({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** A sortable column: `dir` when the table is sorted by it. */
export function SortIcon({ dir }: { dir: 'asc' | 'desc' | null }) {
  return (
    <Svg size={12}>
      {dir !== 'desc' && <path d="M5 6.5L8 3.5l3 3" />}
      {dir !== 'asc' && <path d="M5 9.5l3 3 3-3" />}
    </Svg>
  );
}

export function CloseIcon() {
  return (
    <Svg>
      <path d="M4 4l8 8M12 4l-8 8" />
    </Svg>
  );
}

export function HomeIcon() {
  return (
    <Svg>
      <path d="M2.5 7.5L8 3l5.5 4.5" />
      <path d="M4 6.5V13h3V9.5h2V13h3V6.5" />
    </Svg>
  );
}

export function CodeIcon() {
  return (
    <Svg>
      <path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" />
    </Svg>
  );
}

export function ExamIcon() {
  return (
    <Svg>
      <path d="M5.5 2.5h5v2h-5z" />
      <path d="M5.5 3.5H3.5v10h9v-10h-2" />
      <path d="M5.5 8l1.5 1.5L10.5 6.5" />
    </Svg>
  );
}

export function ImportIcon() {
  return (
    <Svg>
      <path d="M8 2.5v7.5M5 7l3 3 3-3" />
      <path d="M2.5 10.5v3h11v-3" />
    </Svg>
  );
}

export function ExportIcon() {
  return (
    <Svg>
      <path d="M8 10V2.5M5 5.5l3-3 3 3" />
      <path d="M2.5 10.5v3h11v-3" />
    </Svg>
  );
}

export function PracticeIcon() {
  return (
    <Svg>
      <path d="M10.5 2.5l3 3-7.5 7.5H3v-3z" />
      <path d="M9 4l3 3" />
    </Svg>
  );
}

export function ChartIcon() {
  return (
    <Svg>
      <path d="M2.5 2.5v11h11" />
      <path d="M5 10.5l3-3 2 2 3.5-4" />
    </Svg>
  );
}

export function HelpIcon() {
  return (
    <Svg>
      <path d="M2.5 3.25c1.9-.6 3.75-.4 5.5.75v9c-1.75-1.15-3.6-1.35-5.5-.75v-9z" />
      <path d="M13.5 3.25c-1.9-.6-3.75-.4-5.5.75v9c1.75-1.15 3.6-1.35 5.5-.75v-9z" />
    </Svg>
  );
}

export function BellIcon() {
  return (
    <Svg>
      <path d="M4 11V7a4 4 0 018 0v4l1.25 1.5H2.75L4 11z" />
      <path d="M6.75 14a1.4 1.4 0 002.5 0" />
    </Svg>
  );
}

export function PeopleIcon() {
  return (
    <Svg>
      <circle cx="6" cy="5.5" r="2.25" />
      <path d="M1.75 13c.4-2.2 2.1-3.5 4.25-3.5s3.85 1.3 4.25 3.5" />
      <path d="M10.5 3.4a2.25 2.25 0 010 4.2M11.75 9.7c1.3.4 2.2 1.6 2.5 3.3" />
    </Svg>
  );
}

export function ShieldIcon() {
  return (
    <Svg>
      <path d="M8 1.75l5 2v4c0 3.1-2.1 5.4-5 6.5-2.9-1.1-5-3.4-5-6.5v-4l5-2z" />
    </Svg>
  );
}

export function SettingsIcon() {
  // Drawn as sliders: reads as "settings" at 16px better than a cog.
  return (
    <Svg>
      <path d="M2.5 4.5h5M10.5 4.5h3M2.5 11.5h2M7.5 11.5h6" />
      <circle cx="9" cy="4.5" r="1.5" />
      <circle cx="6" cy="11.5" r="1.5" />
    </Svg>
  );
}

export function KeyIcon() {
  return (
    <Svg>
      <circle cx="5.5" cy="10.5" r="2.75" />
      <path d="M7.5 8.5l5.75-5.75M11 5l1.75 1.75M9.5 6.5l1.25 1.25" />
    </Svg>
  );
}

export function SignOutIcon() {
  return (
    <Svg>
      <path d="M6 2.75H3.75a1 1 0 00-1 1v8.5a1 1 0 001 1H6" />
      <path d="M10.5 5L13.5 8l-3 3M13.25 8H6.5" />
    </Svg>
  );
}

export function MoreIcon() {
  return (
    <Svg>
      <circle cx="3.5" cy="8" r="0.75" fill="currentColor" />
      <circle cx="8" cy="8" r="0.75" fill="currentColor" />
      <circle cx="12.5" cy="8" r="0.75" fill="currentColor" />
    </Svg>
  );
}

// A window with its left / right side column, for the task pages' column
// toggles; the column is filled while it is shown.
export function PanelLeftIcon({ filled }: { filled: boolean }) {
  return (
    <Svg>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6 2.5v11" />
      {filled && <rect x="2.75" y="3.25" width="2.5" height="9.5" fill="currentColor" stroke="none" />}
    </Svg>
  );
}

export function PanelRightIcon({ filled }: { filled: boolean }) {
  return (
    <Svg>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M10 2.5v11" />
      {filled && <rect x="10.75" y="3.25" width="2.5" height="9.5" fill="currentColor" stroke="none" />}
    </Svg>
  );
}
