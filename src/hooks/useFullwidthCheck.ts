import { useMemo } from 'react';
import type { EditorMarker } from '../components/CodeEditor';
import {
  findFullwidthIssues,
  fullwidthMarkers,
  summarizeFullwidthIssues,
} from '../lib/fullwidthCheck';
import type { Language } from '../types/exam';

// Live full-width-character warnings for a student editor (lib/fullwidthCheck).
// Returns the markers to overlay — merged after `otherMarkers` (compile
// errors) — and a one-line summary for under the editor (null when clean).
// Pure UI: nothing here touches the keystroke/paste metrics.
export function useFullwidthCheck(
  language: Language | undefined,
  code: string,
  otherMarkers: EditorMarker[],
): { markers: EditorMarker[]; summary: string | null } {
  const issues = useMemo(
    () => (language ? findFullwidthIssues(language, code) : []),
    [language, code],
  );
  const markers = useMemo(
    () => (issues.length === 0 ? otherMarkers : [...otherMarkers, ...fullwidthMarkers(issues)]),
    [issues, otherMarkers],
  );
  return { markers, summary: useMemo(() => summarizeFullwidthIssues(issues), [issues]) };
}
