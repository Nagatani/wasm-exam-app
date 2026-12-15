import type { InitProgressReport } from '@mlc-ai/web-llm';
import {
  GenerationAbortedError,
  generateChatText,
  loadWebLlmEngine,
} from './webllmEngine';
import {
  buildMisconceptionSystemPrompt,
  buildMisconceptionUserPrompt,
  type MisconceptionContextInput,
} from './aiMisconceptionContext';
import { LANGUAGE_LABEL } from '../lib/language';

export type {
  AnonymizedFailureSample,
  AnonymizedStatusCounts,
  MisconceptionContextInput,
} from './aiMisconceptionContext';

export interface SummarizeMisconceptionsOptions {
  onProgress?: (report: InitProgressReport) => void;
  onDelta?: (textSoFar: string) => void;
  signal?: AbortSignal;
}

const GENERATE_FAILURE_MESSAGE = 'つまずき傾向の分析に失敗しました。もう一度お試しください。';

/**
 * Streams an in-browser, strictly anonymized summary of common student
 * misconceptions for a task. Uses the shared WebLLM engine manager and never
 * sends student code or personal data to any external server.
 */
export async function summarizeMisconceptionsStream(
  input: MisconceptionContextInput,
  options?: SummarizeMisconceptionsOptions,
): Promise<string> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw new GenerationAbortedError();
  }

  const engine = await loadWebLlmEngine(options?.onProgress, { scope: 'assist' });
  if (signal?.aborted) {
    throw new GenerationAbortedError();
  }

  const languageLabel = input.language ? LANGUAGE_LABEL[input.language] : undefined;
  const system = buildMisconceptionSystemPrompt();
  const maxTokens = 700;
  const user = buildMisconceptionUserPrompt(input, languageLabel, { others: system, maxReplyTokens: maxTokens });

  const content = await generateChatText(engine, {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature: 0.3,
    maxTokens,
    signal,
    onDelta: options?.onDelta,
    failureMessage: GENERATE_FAILURE_MESSAGE,
  });
  return content;
}
