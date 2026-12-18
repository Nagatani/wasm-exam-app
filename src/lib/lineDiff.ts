// A line diff for comparing two practice submissions (SubmissionDiffDialog):
// the longest common subsequence of lines, then every line kept, removed or
// added in order. Pure, for unit tests.

export interface DiffLine {
  kind: 'same' | 'removed' | 'added';
  text: string;
  // 1-based line numbers in the old / new text (null where the line isn't in it).
  oldNumber: number | null;
  newNumber: number | null;
}

// Past this many cells the table would be too large for a student's code;
// fall back to "everything removed, everything added".
const MAX_CELLS = 4_000_000;

function splitLines(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  // A final newline doesn't make an empty last line.
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const n = a.length;
  const m = b.length;
  const out: DiffLine[] = [];

  if (n * m > MAX_CELLS) {
    a.forEach((text, i) => out.push({ kind: 'removed', text, oldNumber: i + 1, newNumber: null }));
    b.forEach((text, j) => out.push({ kind: 'added', text, oldNumber: null, newNumber: j + 1 }));
    return out;
  }

  // lcs[i][j] = LCS length of a[i..] and b[j..].
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i]!, oldNumber: i + 1, newNumber: j + 1 });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push({ kind: 'removed', text: a[i]!, oldNumber: i + 1, newNumber: null });
      i++;
    } else {
      out.push({ kind: 'added', text: b[j]!, oldNumber: null, newNumber: j + 1 });
      j++;
    }
  }
  for (; i < n; i++) out.push({ kind: 'removed', text: a[i]!, oldNumber: i + 1, newNumber: null });
  for (; j < m; j++) out.push({ kind: 'added', text: b[j]!, oldNumber: null, newNumber: j + 1 });
  return out;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.kind === 'added') added++;
    else if (l.kind === 'removed') removed++;
  }
  return { added, removed };
}
