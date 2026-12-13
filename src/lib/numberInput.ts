// What a number field's text means, or null while it isn't a usable value
// (empty while retyping, "1.5" in an integer field, "-" mid-typing, out of
// range). NumberInput commits only non-null values, so the form never holds
// NaN, a fraction where the server wants an int, or a value it would refuse.
export interface NumberInputRule {
  integer?: boolean;
  min?: number;
  max?: number;
  // The value must be greater than `min` (e.g. a tolerance > 0).
  exclusiveMin?: boolean;
}

export function parseNumberInput(text: string, rule: NumberInputRule = {}): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const pattern = rule.integer ? /^[+-]?\d+$/ : /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
  if (!pattern.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return null;
  if (rule.min !== undefined && (rule.exclusiveMin ? value <= rule.min : value < rule.min)) return null;
  if (rule.max !== undefined && value > rule.max) return null;
  return value;
}
