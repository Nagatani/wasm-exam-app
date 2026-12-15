// Structured (JSON-schema constrained) requests to the in-browser LLM: the
// retry-with-feedback loop and the code-fence fallback. Kept free of the
// `@mlc-ai/web-llm` import so it is unit-testable under Node and doesn't pull
// the engine into a bundle; webllmEngine.ts wires in the live engine.
import { stripThinkingBlocks } from './aiModelConfig.ts';
import { estimateTokens, promptBudget, PromptTooLongError, truncateToTokens } from './promptBudget.ts';

export class GenerationAbortedError extends Error {
  constructor(message = '生成を中断しました。') {
    super(message);
    this.name = 'GenerationAbortedError';
  }
}

export function isGenerationAbortedError(err: unknown): err is GenerationAbortedError {
  return err instanceof GenerationAbortedError;
}

// WebLLM's error for a prompt longer than the context window. promptBudget.ts
// keeps prompts under it by an estimate; should the estimate fall short, the
// student / teacher still gets a message they can act on, not the English one.
export function isContextWindowExceeded(err: unknown): boolean {
  return err instanceof Error && err.name === 'ContextWindowSizeExceededError';
}

// A streamed text reply cut off at max_tokens ends mid-sentence; say so
// rather than show it as if complete.
export const TRUNCATION_NOTE = '…（長さの上限に達したため、ここで途切れています）';

export function withTruncationNote(text: string): string {
  return `${text}${TRUNCATION_NOTE}`;
}

export const TRUNCATED_REPLY_MESSAGE =
  'AIの出力が長すぎて途中で切れました。もう一度お試しください（内容は毎回変わります）。';

/**
 * Strips surrounding markdown code fences (```json ... ``` or ``` ... ```) from
 * a model response when JSON.parse fails on the raw text.
 */
export function stripMarkdownCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fullFence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fullFence) {
    return fullFence[1].trim();
  }
  const embeddedFence = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
  if (embeddedFence) {
    return embeddedFence[1].trim();
  }
  return trimmed;
}

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

// The slice of the WebLLM engine this module uses.
export interface StructuredJsonEngine {
  chat: {
    completions: {
      create(request: {
        messages: ChatMessage[];
        response_format: { type: 'json_object'; schema: string };
        temperature: number;
        max_tokens: number;
        extra_body?: Record<string, unknown>;
      }): Promise<{
        choices: Array<{ finish_reason?: string | null; message?: { content?: string | null } }>;
      }>;
    };
  };
}

export interface StructuredJsonRequestOptions<T, E = StructuredJsonEngine> {
  engine: E;
  system: string;
  user: string;
  schema: string;
  validate: (value: unknown) => value is T;
  maxTokens: number;
  temperature?: number;
  signal?: AbortSignal;
  /** Number of automatic retries after the initial attempt on JSON/schema failure. Defaults to 1. */
  maxRetries?: number;
  parseErrorMessage?: string;
  validationErrorMessage?: string;
}

export interface StructuredJsonHooks {
  extraBody?: Record<string, unknown>;
  // Bracket every completion call (the engine's idle-unload bookkeeping).
  onBegin?: () => void;
  onEnd?: () => void;
}

/**
 * Sends a JSON-schema constrained chat completion request with an explicit
 * `max_tokens` cap, markdown code-fence stripping fallback, and automatic retry
 * with validation feedback on JSON parse or schema validation failure.
 */
export async function requestStructuredJsonWith<T>(
  options: StructuredJsonRequestOptions<T>,
  hooks: StructuredJsonHooks = {},
): Promise<T> {
  const {
    engine,
    system,
    user,
    schema,
    validate,
    maxTokens,
    temperature = 0.5,
    signal,
    maxRetries = 1,
    parseErrorMessage = 'AIの出力を解析できませんでした。もう一度お試しください。',
    validationErrorMessage = 'AIの出力の形式が正しくありませんでした。もう一度お試しください。',
  } = options;

  let lastError: Error = new Error(parseErrorMessage);
  let lastRawContent = '';
  let lastFeedback = '';
  // The previous reply was cut off at max_tokens: showing it again only
  // takes room, so the retry gets the feedback alone.
  let lastTruncated = false;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      throw new GenerationAbortedError();
    }

    const messages: ChatMessage[] = [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ];
    if (attempt > 0) {
      const feedback = `直前の出力は次の理由で受理できませんでした: ${lastFeedback}\n指定されたJSONスキーマに厳密に従った有効なJSONオブジェクトのみを出力してください。コードブロック（\`\`\`）や説明文は一切含めないでください。`;
      // The previous reply goes back only as far as the context window allows.
      // (16: per-message rounding of the estimate.)
      const room =
        promptBudget(maxTokens) - estimateTokens(`${system}\n${user}\n${feedback}`) - 16;
      const previous = lastTruncated || room < 50 ? '' : truncateToTokens(lastRawContent, room);
      if (previous) {
        messages.push(
          { role: 'assistant', content: previous },
          { role: 'user', content: feedback },
        );
      } else {
        // Without the reply itself, the feedback stands alone in the user turn.
        messages[1] = { role: 'user', content: `${user}\n\n（注意）${feedback}` };
      }
    }

    let completion;
    hooks.onBegin?.();
    try {
      completion = await engine.chat.completions.create({
        messages,
        response_format: { type: 'json_object', schema },
        temperature,
        max_tokens: maxTokens,
        ...(hooks.extraBody ? { extra_body: hooks.extraBody } : {}),
      });
    } catch (err) {
      if (signal?.aborted) {
        throw new GenerationAbortedError();
      }
      if (isContextWindowExceeded(err)) throw new PromptTooLongError();
      throw err;
    } finally {
      hooks.onEnd?.();
    }

    const finishReason = completion.choices[0]?.finish_reason;
    if (signal?.aborted || finishReason === 'abort') {
      throw new GenerationAbortedError();
    }

    const raw = stripThinkingBlocks(completion.choices[0]?.message?.content ?? '');
    lastRawContent = raw;
    lastTruncated = false;

    if (finishReason === 'length') {
      // Cut off at max_tokens: the JSON can't be complete (and if it happens
      // to parse, a string in it was cut). Ask for a shorter one.
      lastError = new Error(TRUNCATED_REPLY_MESSAGE);
      lastFeedback =
        '出力が長すぎて途中で切れました。各フィールドを短く（問題文は簡潔に、コード中のコメントは最小限に）して、JSONを最後の } まで出力してください。';
      lastTruncated = true;
      continue;
    }

    let parsed: unknown;
    let parsedOk = false;
    try {
      parsed = JSON.parse(raw);
      parsedOk = true;
    } catch {
      try {
        parsed = JSON.parse(stripMarkdownCodeFence(raw));
        parsedOk = true;
      } catch {
        parsedOk = false;
      }
    }

    if (!parsedOk) {
      lastError = new Error(parseErrorMessage);
      lastFeedback = '有効なJSONとして解析できませんでした。';
      continue;
    }

    if (!validate(parsed)) {
      lastError = new Error(validationErrorMessage);
      lastFeedback = '必須フィールドが不足しているか、型・内容がスキーマと一致しませんでした。';
      continue;
    }

    return parsed;
  }

  throw lastError;
}
