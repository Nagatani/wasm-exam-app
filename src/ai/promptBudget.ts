// Keeping a prompt inside the model's context window. Every catalog model has
// a 4096-token window (prebuiltAppConfig's context_window_size; checked by
// aiModelConfig.test.ts), and WebLLM rejects a longer prompt outright
// (ContextWindowSizeExceededError → a generic "生成に失敗しました") and cuts
// the reply off when prompt + reply reach it. Prompts used to be cut by
// characters (3500 of statement, 4000 of solution, …), which in Japanese is
// about as many tokens and could overflow. Here the variable parts of a prompt
// are cut to a token budget instead, least important first, with a visible
// marker. Pure, so it is unit-tested.

export const CONTEXT_WINDOW_TOKENS = 4096;

// The chat template's role markers per message, and the estimate's error.
const SAFETY_TOKENS = 160;

// A conservative estimate of the model's token count. Qwen-family tokenizers
// give ~3-4 ASCII characters per token for code and English and about one
// token per Japanese character or less, but every digit is a token of its own
// and so is the space or newline after one (measured with Qwen3.5 4B: 40 lines
// of two numbers, 231 characters, were 231 tokens — 2.5 times the old
// "2.5 ASCII characters per token" estimate), and test inputs are mostly
// numbers. Overestimating only costs prompt text.
export function estimateTokens(text: string): number {
  let ascii = 0;
  let other = 0;
  let afterDigit = false;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    const digit = code >= 0x30 && code <= 0x39;
    if (digit || (afterDigit && /\s/.test(ch)) || code >= 0x80) other += 1;
    else ascii += 1;
    afterDigit = digit;
  }
  return Math.ceil(ascii / 2.5 + other);
}

export const TRUNCATION_MARK = '…（長いため以下を省略）';
const HEAD_TRUNCATION_MARK = '（長いため以前を省略）…';

// `text` cut to at most `maxTokens` (estimated, marker included): its head,
// or its tail with keep = 'tail'.
export function truncateToTokens(text: string, maxTokens: number, keep: 'head' | 'tail' = 'head'): string {
  if (estimateTokens(text) <= maxTokens) return text;
  const mark = keep === 'head' ? `\n${TRUNCATION_MARK}` : `${HEAD_TRUNCATION_MARK}\n`;
  const room = maxTokens - estimateTokens(mark);
  if (room <= 0) return '';
  const chars = [...text];
  // The longest prefix (or suffix) that fits.
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const piece = keep === 'head' ? chars.slice(0, mid) : chars.slice(chars.length - mid);
    if (estimateTokens(piece.join('')) <= room) lo = mid;
    else hi = mid - 1;
  }
  const piece = (keep === 'head' ? chars.slice(0, lo) : chars.slice(chars.length - lo)).join('');
  return keep === 'head' ? `${piece}${mark}` : `${mark}${piece}`;
}

// The tokens a request may spend on its messages: the window minus the reply
// and a margin.
export function promptBudget(maxReplyTokens: number, contextWindow = CONTEXT_WINDOW_TOKENS): number {
  return contextWindow - maxReplyTokens - SAFETY_TOKENS;
}

export class PromptTooLongError extends Error {
  constructor() {
    super('入力が長すぎて AI に渡せませんでした。問題文やコードを短くしてから、もう一度お試しください。');
    this.name = 'PromptTooLongError';
  }
}

export interface PromptPart {
  text: string;
  // Never cut below this many tokens.
  minTokens: number;
  keep?: 'head' | 'tail';
}

/**
 * Cuts `parts` so that `fixed` (everything else in the request: the system
 * prompt, labels, other messages) plus the parts fit `budget` tokens.
 * `shrinkOrder` lists the parts least important first; each is cut down to
 * its `minTokens` before the next is touched. Throws PromptTooLongError when
 * even the minimums don't fit.
 */
export function fitPromptParts<K extends string>(
  fixed: string,
  parts: Record<K, PromptPart>,
  shrinkOrder: readonly K[],
  budget: number,
): { parts: Record<K, string>; truncated: K[] } {
  const tokens = {} as Record<K, number>;
  let total = estimateTokens(fixed);
  for (const key of Object.keys(parts) as K[]) {
    tokens[key] = estimateTokens(parts[key].text);
    total += tokens[key];
  }
  const out = {} as Record<K, string>;
  for (const key of Object.keys(parts) as K[]) out[key] = parts[key].text;
  const truncated: K[] = [];
  let overflow = total - budget;
  for (const key of shrinkOrder) {
    if (overflow <= 0) break;
    const part = parts[key];
    const spare = tokens[key] - part.minTokens;
    if (spare <= 0) continue;
    const target = tokens[key] - Math.min(spare, overflow);
    out[key] = truncateToTokens(part.text, target, part.keep);
    overflow -= tokens[key] - estimateTokens(out[key]);
    truncated.push(key);
  }
  if (overflow > 0) throw new PromptTooLongError();
  return { parts: out, truncated };
}

/**
 * Renders a message whose variable `parts` are cut (fitPromptParts) so that
 * `others` (the rest of the request: system prompt, other messages) plus the
 * rendered message fit the room left for a reply of `maxReplyTokens`.
 */
export function renderWithinBudget<K extends string>(
  others: string,
  parts: Record<K, PromptPart>,
  shrinkOrder: readonly K[],
  maxReplyTokens: number,
  render: (parts: Record<K, string>) => string,
): string {
  const empty = {} as Record<K, string>;
  for (const key of Object.keys(parts) as K[]) empty[key] = '';
  const { parts: fitted } = fitPromptParts(
    `${others}\n${render(empty)}`,
    parts,
    shrinkOrder,
    promptBudget(maxReplyTokens),
  );
  return render(fitted);
}
