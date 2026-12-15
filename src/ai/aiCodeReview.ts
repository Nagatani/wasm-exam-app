import type { InitProgressReport } from '@mlc-ai/web-llm';
import {
  GenerationAbortedError,
  generateChatText,
  loadWebLlmEngine,
} from './webllmEngine';
import {
  buildCodeReviewSystemPrompt,
  buildCodeReviewUserPrompt,
  type CodeReviewContext,
} from './aiCodeReviewContext';
import { LANGUAGE_LABEL } from '../lib/language';

export type { CodeReviewContext } from './aiCodeReviewContext';

export interface ReviewAcCodeOptions {
  onProgress?: (report: InitProgressReport) => void;
  onDelta?: (textSoFar: string) => void;
  signal?: AbortSignal;
}

const GENERATE_FAILURE_MESSAGE = 'コードレビューの生成に失敗しました。もう一度お試しください。';

/**
 * Streams a concise post-AC code review (readability, edge cases, complexity)
 * for a student's accepted solution in PRACTICE mode.
 */
export async function reviewAcCodeStream(
  ctx: CodeReviewContext,
  options?: ReviewAcCodeOptions,
): Promise<string> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw new GenerationAbortedError();
  }

  const engine = await loadWebLlmEngine(options?.onProgress, { scope: 'hint' });
  if (signal?.aborted) {
    throw new GenerationAbortedError();
  }

  const languageLabel = LANGUAGE_LABEL[ctx.language];
  const system = buildCodeReviewSystemPrompt(ctx.language, languageLabel);
  const maxTokens = 450;
  const user = buildCodeReviewUserPrompt(ctx, languageLabel, { others: system, maxReplyTokens: maxTokens });

  const content = await generateChatText(engine, {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature: 0.4,
    maxTokens,
    signal,
    onDelta: options?.onDelta,
    failureMessage: GENERATE_FAILURE_MESSAGE,
  });
  return content;
}
