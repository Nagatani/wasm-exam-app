import type { ReactNode } from 'react';

/** What went wrong, read out as soon as it appears; nothing without a message. */
export function ErrorText({ children, className = 'text-sm' }: { children: ReactNode; className?: string }) {
  if (!children) return null;
  return (
    <p role="alert" className={`text-danger ${className}`}>
      {children}
    </p>
  );
}
