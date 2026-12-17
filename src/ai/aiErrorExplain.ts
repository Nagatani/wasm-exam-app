import type { InitProgressReport, MLCEngineInterface } from '@mlc-ai/web-llm';
import {
  GenerationAbortedError,
  generateChatText,
  loadWebLlmEngine,
} from './webllmEngine';
import {
  buildErrorExplainContext,
  buildErrorExplainSystemPrompt,
  looksLikeFixCode,
  type ErrorExplainContext,
} from './aiErrorExplainContext';
import { looksNonJapanese } from './japaneseText';
import { looksDegenerate, UnsuitableReplyError } from './aiHintContext';
import type { ModelPresetId } from './aiModelConfig';
import { LANGUAGE_LABEL } from '../lib/language';

export {
  hasExplainableError,
  type ErrorExplainContext,
} from './aiErrorExplainContext';

export interface ExplainErrorOptions {
  onProgress?: (report: InitProgressReport) => void;
  onDelta?: (textSoFar: string) => void;
  signal?: AbortSignal;
  // Another model than the student's choice (the real-model evaluation).
  modelPresetId?: ModelPresetId;
}

const GENERATE_FAILURE_MESSAGE = 'エラー解説の生成に失敗しました。もう一度お試しください。';
const CONTAINS_CODE_MESSAGE =
  'AIの解説が適切でなかった（修正後のコードを含む、同じ言葉の繰り返しなど）ため表示を取り消しました。もう一度お試しください（内容は毎回変わります）。';
const MAX_ATTEMPTS = 2;

async function requestErrorExplainOnce(
  engine: MLCEngineInterface,
  ctx: ErrorExplainContext,
  attempt: number,
  options?: ExplainErrorOptions,
): Promise<string> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw new GenerationAbortedError();
  }

  const languageLabel = LANGUAGE_LABEL[ctx.language];
  const system = buildErrorExplainSystemPrompt(ctx.language, languageLabel, attempt);
  const user = buildErrorExplainContext(ctx);

  const content = await generateChatText(engine, {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature: 0.3,
    maxTokens: 350,
    signal,
    onDelta: options?.onDelta,
    failureMessage: GENERATE_FAILURE_MESSAGE,
  });
  if (looksLikeFixCode(content, ctx.language) || looksDegenerate(content) || looksNonJapanese(content)) {
    throw new UnsuitableReplyError(CONTAINS_CODE_MESSAGE);
  }
  return content;
}

/**
 * Streams a beginner-friendly Japanese explanation of a compiler or runtime
 * error (CE / RE / TLE / MLE) in PRACTICE mode without leaking fix code or
 * hidden test outputs.
 */
export async function explainErrorStream(
  ctx: ErrorExplainContext,
  options?: ExplainErrorOptions,
): Promise<string> {
  if (options?.signal?.aborted) {
    throw new GenerationAbortedError();
  }

  const engine = await loadWebLlmEngine(options?.onProgress, { scope: 'hint', presetId: options?.modelPresetId });

  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      options?.onDelta?.('');
    }
    try {
      return await requestErrorExplainOnce(engine, ctx, attempt, options);
    } catch (err) {
      if (err instanceof GenerationAbortedError) {
        throw err;
      }
      lastError = err;
      if (!(err instanceof UnsuitableReplyError)) {
        throw err;
      }
    }
  }
  throw lastError;
}
