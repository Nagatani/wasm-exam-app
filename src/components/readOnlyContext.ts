import { createContext } from 'react';

// True inside a page section the current teacher may only view (an exam they
// neither created, co-edit nor administer — server/src/lib/examAccess.ts).
// Form controls there sit in a disabled <fieldset>; CodeEditor, which isn't
// a form control, reads this to become read-only too.
export const ReadOnlyContext = createContext(false);
