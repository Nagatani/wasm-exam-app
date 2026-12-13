// The lines of a program's output as SampleDiff shows them: CRLF as LF, and
// the newline(s) at the very end dropped — the judge ignores them, so
// "3\n" (println) vs. an expected "3" is not a line-count difference. Empty
// output has no lines.
export function outputLines(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  return normalized === '' ? [] : normalized.split('\n');
}
