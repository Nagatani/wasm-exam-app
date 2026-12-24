// AI作問サポート: boundary inputs taken from the reference solution itself.
// Small models are told to include boundary values but mostly don't (a
// "境界の値" ねらい got inputs 20 / 10 / 30 / 1 for `elif n >= 20`, so writing
// `>` passed every case). For a task whose inputs are one integer each, the
// integer constants the solution compares against give the boundaries: c - 1,
// c and c + 1 for each. The caller runs the solution on them, as on any
// generated input, so their expected outputs are real. Pure, for unit tests.

const INTEGER_INPUT = /^-?\d+$/;

// `op const` and `const op`, where op is a comparison (not `=>`, `->`, `<<`,
// `>>`, `<-`, or an assignment). Constants are whole integer literals that
// stand alone on their side: the 2 of `n % 2 == 0` or `x < 2 * k` is an
// operand of arithmetic, not a boundary.
const OP = String.raw`(?:<=|>=|===|!==|==|!=|<|>)`;
const AFTER_OP = new RegExp(
  String.raw`(?<![=<>!\-])${OP}(?![=<>])\s*(-?\d+)(?![\d.\w])(?!\s*[%*/+\-])`,
  'g',
);
const BEFORE_OP = new RegExp(String.raw`(?<![\w.%*/+\-]\s*)(-?\d+)\s*${OP}(?![=<>\-])`, 'g');

// The integer constants `solutionCode` compares against, in order of appearance.
export function comparisonConstants(solutionCode: string): number[] {
  const found: Array<{ at: number; value: number }> = [];
  for (const re of [AFTER_OP, BEFORE_OP]) {
    re.lastIndex = 0;
    for (const m of solutionCode.matchAll(re)) {
      const value = Number(m[1]);
      if (Number.isSafeInteger(value)) found.push({ at: m.index ?? 0, value });
    }
  }
  found.sort((a, b) => a.at - b.at);
  return [...new Set(found.map((f) => f.value))];
}

// Inputs for the boundaries of `solutionCode` that `inputs` don't have yet:
// only when every input is one integer, never negative when no input is, at
// most `max`, ending in a newline when the existing inputs do.
export function boundaryInputs(solutionCode: string, inputs: readonly string[], max = 6): string[] {
  const values = inputs.map((s) => s.trim());
  if (values.length === 0 || !values.every((v) => INTEGER_INPUT.test(v))) return [];
  const allowNegative = values.some((v) => v.startsWith('-'));
  const existing = new Set(values.map((v) => String(Number(v))));
  const newline = inputs.some((s) => s.endsWith('\n')) ? '\n' : '';
  const out: string[] = [];
  for (const c of comparisonConstants(solutionCode)) {
    for (const v of [c - 1, c, c + 1]) {
      const key = String(v);
      if ((!allowNegative && v < 0) || existing.has(key)) continue;
      existing.add(key);
      out.push(key + newline);
      if (out.length >= max) return out;
    }
  }
  return out;
}

const INTEGERS_ONLY = /^\s*-?\d+(?:\s+-?\d+)*\s*$/;

/**
 * 解答例から境界値を提案 (no AI): boundaryInputs() for single integers; for
 * inputs of several, the first such input with one of its integers replaced by
 * a boundary. A leading count (N, then N values or N lines) is left alone, and
 * of the values it counts only the first is replaced.
 */
export function boundaryCandidates(solutionCode: string, inputs: readonly string[], max = 12): string[] {
  if (inputs.every((s) => INTEGER_INPUT.test(s.trim()))) return boundaryInputs(solutionCode, inputs, max);
  const base = inputs.find((s) => INTEGERS_ONLY.test(s) && !INTEGER_INPUT.test(s.trim()));
  if (base === undefined) return [];
  const tokens = [...base.matchAll(/-?\d+/g)];
  const count = Number(tokens[0]![0]);
  const lines = base.trim().split(/\r?\n/);
  const counted = INTEGER_INPUT.test(lines[0]!.trim()) && (tokens.length - 1 === count || lines.length - 1 === count);
  const places = counted ? tokens.slice(1, 2) : tokens;
  const allowNegative = inputs.some((s) => /(^|\s)-\d/.test(s));
  const existing = new Set(inputs.map((s) => s.trim()));
  const out: string[] = [];
  for (const c of comparisonConstants(solutionCode)) {
    for (const place of places) {
      for (const v of [c - 1, c, c + 1]) {
        if (!allowNegative && v < 0) continue;
        const input = base.slice(0, place.index) + String(v) + base.slice(place.index + place[0].length);
        if (existing.has(input.trim())) continue;
        existing.add(input.trim());
        out.push(input);
        if (out.length >= max) return out;
      }
    }
  }
  return out;
}
