import { createContext } from 'react';
import type { UserProfile } from '../types/user';

// Kept apart from AuthContext.tsx (the provider component) and useAuth.ts
// so each module exports either components or non-components, never both —
// React Fast Refresh only hot-swaps component-only modules.
export interface AuthContextValue {
  profile: UserProfile | null;
  loading: boolean;
  // The session couldn't be checked (server unreachable); retried on its own.
  unreachable: boolean;
  // The signed-in user's session ended while a page was open; the page (and
  // what was typed in it) stays, under SessionExpiredDialog.
  sessionExpired: boolean;
  refresh: () => Promise<void>;
  // Check the session again now.
  retry: () => void;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);
