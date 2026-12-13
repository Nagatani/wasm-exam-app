import type { InitProgressReport, MLCEngineInterface } from '@mlc-ai/web-llm';
import {
  beginWebLlmGeneration,
  endWebLlmGeneration,
  GenerationAbortedError,
  getWebLlmExtraBody,
  loadWebLlmEngine,
} from './webllmEngine';
import { stripThinkingBlocks } from './aiModelConfig';
import type { JudgeVerdict } from '../types/student';
import {
  buildHintUserMessage,
  looksDegenerate,
  looksLikeCode,
  MAX_FOLLOW_UP_QUESTION_CHARS,
  MAX_FOLLOW_UP_TURNS,
  type HintContext,
  type HintStage,
} from './aiHintContext';
import { LANGUAGE_LABEL } from '../lib/language';

export {
  HINT_STAGE_LABEL,
  MAX_FOLLOW_UP_QUESTION_CHARS,
  MAX_FOLLOW_UP_TURNS,
  type HintContext,
  type HintStage,
} from './aiHintContext';

export interface HintFollowUpExchange {
  question: string;
  answer: string;
}

export interface HintFollowUpInput {
  stage: HintStage;
  ctx: HintContext;
  hintText: string;
  history: HintFollowUpExchange[];
  question: string;
}

export interface GenerateHintOptions {
  onProgress?: (report: InitProgressReport) => void;
  /**
   * Called as streamed tokens arrive with the accumulated hint text so far.
   * Called with `''` if an attempt is rejected by the code-leak guard and
   * retried.
   */
  onDelta?: (textSoFar: string) => void;
  signal?: AbortSignal;
}

// Staged, non-revealing hints for practice-mode tasks — uses the shared
// WebLLM engine manager (./webllmEngine.ts) so the downloaded model and
// worker are reused across features without coupling to aiAssist.ts.

// 実測での知見（2026-09-19、実際にモデルを走らせて確認）:
// - ステージ1は「抽象的な着眼点だけ」と指示しても、具体的な仕組み名（「最後の要素を
//   読み込めていない」等）まで踏み込んでしまうことがあった。「どの処理が」「何回」と
//   いった仕組みの名指しを明示的に禁止する。
// - ステージ3の「簡単な擬似コード（1行程度）までは可」という許容は、単純な1行バグの
//   問題では実質的に修正済みコードそのものを書かせる抜け道になっていた（実例:
//   「正しいのは `for (int i = 0; i < n; i++)` です」とそのまま出力）。この許容を
//   撤廃し、コード・擬似コード・具体的な条件式を全ステージで一律禁止する。
// 実測（2026-12-13、Qwen3.5 2B / 4B、典型的な1行バグ5種 × 各段階3回）:
// 「修正の考え方を説明して」「具体的な修正は書かないで」という内容の禁止は守られず、
// 4B では修正方針（旧ヒント3）の11/12が修正内容を文章でそのまま述べ、着眼点（ヒント1）
// も12/12が具体的な仕組みを名指しした。そこで「何を書かないか」ではなく「何を書くか」
// を変えた:
// 1 = 問題文の条件・例への注目（モデルに生徒のコードを見せない: buildHintUserMessage）
// 2 = 手で追うための具体的な入力と、注目する値（確かめ方）。修正内容を述べた割合は
//     11/12 → 2回の計測で計 8/30（約3割）に下がった。ヒント1は 4B で 0/15。
// 3 = 見直す場所（処理のまとまりの名前）。原因に触れることが多いため最後に置き、
//     新しい問題の既定の公開段階（aiHintMaxStage = 2）には含めない。
const STAGE_INSTRUCTION: Record<HintStage, string> = {
  1: '生徒への問いかけを1〜2文で書いてください。問題文の条件や入出力例のうち、見落としやすいもの（境界の値、負の数、0、範囲の端、並べ替えの順序など）を1つ取り上げ、「自分のコードはその場合にどう動くか、確かめてみましょう」という形で問いかけます。生徒のコードは見せていません。コードの内容を推測して述べないでください。',
  2: '生徒が自分で原因に気づけるように、手で追って確かめるための小さな具体的な入力を1つ選び、「この入力でプログラムを1行ずつ追い、〇〇の値（または出力）がどう変わるかを紙に書いて、問題文から期待される結果と比べてみましょう」という形で、確かめ方の手順を示してください。原因が何か、どこをどう直せばよいかは一切述べないでください。',
  3: 'コードの中で見直してほしい場所を、処理のまとまりの名前（例: 「繰り返しの範囲を決めている部分」「最初に値を用意している部分」「条件を判定している部分」）で1つだけ示し、「そこが問題文の求めることと合っているか確かめてみましょう」と促してください。その場所の何が間違っているか、正しい値や条件は何か、どう直すかは一切述べないでください。',
};

// Blanket rule applied to every stage, on top of the per-stage instruction
// above — the per-stage wording alone wasn't reliable (see the 2026-09-19
// note above), so this is stated again explicitly at the end of the system
// prompt as a hard constraint.
const NO_CODE_RULE =
  '重要な制約: どのステージであっても、修正後のコード・擬似コード・具体的な条件式や行（for文、if文、比較演算子、具体的な数値を使った式など）を一切書かないでください。コードの一部であっても不可です。説明はすべて自然な日本語の文章だけで行ってください。';

function isCompileErrorGuardActive(stage: HintStage, verdict: JudgeVerdict): boolean {
  return stage === 1 && verdict.overallStatus === 'CE';
}

const GENERATE_FAILURE_MESSAGE = 'ヒントの生成に失敗しました。もう一度お試しください。';
const CONTAINS_CODE_MESSAGE =
  'AIの回答がヒントとして適切でなかった（コードを含む、同じ言葉の繰り返しなど）ため表示を取り消しました。もう一度お試しください（内容は毎回変わります）。';

// How many times to silently retry when the guard catches code in the
// output, before giving up and surfacing CONTAINS_CODE_MESSAGE to the
// caller. Observed while tuning this (2026-09-19): for a single-line fix
// (e.g. a loop-bound off-by-one), stage 3 kept rewriting the corrected line
// across every attempt regardless of NO_CODE_RULE or the escalating retry
// nudge below — for that class of bug this ceiling appears to be the 3B
// model's, not something more retries fix. Kept at 2 (not higher) so a
// doomed case fails in ~2x the generation time instead of ~4x with the
// student staring at "生成中..." the whole way.
const MAX_ATTEMPTS = 2;

function buildRetryNudge(attempt: number): string {
  if (attempt === 0) return '';
  return `\n\n（注意: 直前の回答にはコードやそれに近い具体的な記述が含まれていたため却下されました。今回は、変数名や処理の意図に触れるのは構いませんが、for/if/while などの構文や比較演算子、具体的な条件式を一文字も使わずに、完全に自然な日本語の文章だけで説明し直してください。）`;
}

async function requestHintOnce(
  engine: MLCEngineInterface,
  stage: HintStage,
  ctx: HintContext,
  attempt: number,
  options?: GenerateHintOptions,
): Promise<string> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw new GenerationAbortedError();
  }

  const languageLabel = LANGUAGE_LABEL[ctx.language];
  // A CE at stage 1 has no useful "approach" to point at yet beyond "it
  // doesn't compile" — nudge the model toward that rather than guessing.
  const extraGuard = isCompileErrorGuardActive(stage, ctx.verdict)
    ? '\n\nこの生徒のコードはまだコンパイルが通っていません。まずはエラーメッセージが指している箇所を確認するよう促してください。'
    : '';

  const system = `あなたはプログラミング学習者を指導するアシスタントです。生徒が演習問題に取り組んでいて、まだ正解していません。生徒に「答えそのもの」や「そのまま貼り付ければ動く修正済みコード」を教えてはいけません。教えるのはヒントだけです。

${STAGE_INSTRUCTION[stage]}${extraGuard}

${NO_CODE_RULE}${buildRetryNudge(attempt)}

回答は日本語で、2〜4文程度の短い文章のみにしてください。見出しや箇条書き、コードブロック（\`\`\`）は使わないでください。`;

  const user = buildHintUserMessage(stage, ctx, languageLabel);

  let accumulated = '';
  let abortedByEngine = false;
  const extraBody = getWebLlmExtraBody({ enableThinking: false });

  beginWebLlmGeneration();
  try {
    const stream = await engine.chat.completions.create({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      // Lower than aiAssist.ts's draft generation (0.7) — a hint should be
      // a fairly literal application of the stage instruction, not a
      // creative one; less sampling variance means fewer chances to
      // wander into forbidden territory (see NO_CODE_RULE above).
      temperature: 0.4,
      max_tokens: 300,
      stream: true,
      ...(extraBody ? { extra_body: extraBody } : {}),
    });

    for await (const chunk of stream) {
      if (signal?.aborted) {
        abortedByEngine = true;
        break;
      }
      const choice = chunk.choices[0];
      const delta = choice?.delta?.content;
      if (delta) {
        accumulated += delta;
        options?.onDelta?.(stripThinkingBlocks(accumulated));
      }
      if (choice?.finish_reason === 'abort') {
        abortedByEngine = true;
      }
    }
  } catch (err) {
    if (signal?.aborted) {
      throw new GenerationAbortedError();
    }
    throw new Error(GENERATE_FAILURE_MESSAGE, { cause: err });
  } finally {
    endWebLlmGeneration();
  }

  if (abortedByEngine || signal?.aborted) {
    throw new GenerationAbortedError();
  }

  const content = stripThinkingBlocks(accumulated).trim();
  if (!content) {
    throw new Error(GENERATE_FAILURE_MESSAGE);
  }
  if (looksLikeCode(content, ctx.language) || looksDegenerate(content)) {
    throw new Error(CONTAINS_CODE_MESSAGE);
  }
  return content;
}

export async function generateHint(
  stage: HintStage,
  ctx: HintContext,
  options?: GenerateHintOptions,
): Promise<string> {
  if (options?.signal?.aborted) {
    throw new GenerationAbortedError();
  }

  // loadWebLlmEngine() already throws a friendly Japanese message on failure —
  // let it propagate as-is.
  const engine = await loadWebLlmEngine(options?.onProgress, { scope: 'hint' });

  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      options?.onDelta?.('');
    }
    try {
      return await requestHintOnce(engine, stage, ctx, attempt, options);
    } catch (err) {
      if (err instanceof GenerationAbortedError) {
        throw err;
      }
      lastError = err;
      // Only worth retrying when the *content itself* was rejected — a
      // model/network failure (GENERATE_FAILURE_MESSAGE) won't be fixed by
      // resampling the same request.
      if (!(err instanceof Error) || err.message !== CONTAINS_CODE_MESSAGE) {
        throw err;
      }
    }
  }
  throw lastError;
}

const FOLLOW_UP_FAILURE_MESSAGE = '質問への回答の生成に失敗しました。もう一度お試しください。';

async function requestFollowUpOnce(
  engine: MLCEngineInterface,
  input: HintFollowUpInput,
  sanitizedQuestion: string,
  attempt: number,
  options?: GenerateHintOptions,
): Promise<string> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw new GenerationAbortedError();
  }

  const { stage, ctx, hintText, history } = input;
  const languageLabel = LANGUAGE_LABEL[ctx.language];
  const extraGuard = isCompileErrorGuardActive(stage, ctx.verdict)
    ? '\n\nこの生徒のコードはまだコンパイルが通っていません。まずはエラーメッセージが指している箇所を確認するよう促してください。'
    : '';

  const system = `あなたはプログラミング学習者を指導するアシスタントです。生徒が先ほど表示されたヒントについて追加の質問をしています。専門用語の意味や考え方を分かりやすく補足してください。ただし、生徒に「答えそのもの」や「修正済みコード」を教えてはいけません。現在のヒント段階以上の情報には踏み込まないでください。

${STAGE_INSTRUCTION[stage]}${extraGuard}

${NO_CODE_RULE}${buildRetryNudge(attempt)}

回答は日本語で、2〜4文程度の短い文章のみにしてください。見出しや箇条書き、コードブロック（\`\`\`）は使わないでください。`;

  const userContext = buildHintUserMessage(stage, ctx, languageLabel);

  const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [
    { role: 'system', content: system },
    { role: 'user', content: userContext },
    { role: 'assistant', content: hintText },
  ];

  for (const turn of history.slice(-MAX_FOLLOW_UP_TURNS)) {
    messages.push(
      { role: 'user', content: turn.question },
      { role: 'assistant', content: turn.answer },
    );
  }
  messages.push({ role: 'user', content: sanitizedQuestion });

  let accumulated = '';
  let abortedByEngine = false;
  const extraBody = getWebLlmExtraBody({ enableThinking: false });

  beginWebLlmGeneration();
  try {
    const stream = await engine.chat.completions.create({
      messages,
      temperature: 0.4,
      max_tokens: 280,
      stream: true,
      ...(extraBody ? { extra_body: extraBody } : {}),
    });

    for await (const chunk of stream) {
      if (signal?.aborted) {
        abortedByEngine = true;
        break;
      }
      const choice = chunk.choices[0];
      const delta = choice?.delta?.content;
      if (delta) {
        accumulated += delta;
        options?.onDelta?.(stripThinkingBlocks(accumulated));
      }
      if (choice?.finish_reason === 'abort') {
        abortedByEngine = true;
      }
    }
  } catch (err) {
    if (signal?.aborted) {
      throw new GenerationAbortedError();
    }
    throw new Error(FOLLOW_UP_FAILURE_MESSAGE, { cause: err });
  } finally {
    endWebLlmGeneration();
  }

  if (abortedByEngine || signal?.aborted) {
    throw new GenerationAbortedError();
  }

  const content = stripThinkingBlocks(accumulated).trim();
  if (!content) {
    throw new Error(FOLLOW_UP_FAILURE_MESSAGE);
  }
  if (looksLikeCode(content, ctx.language) || looksDegenerate(content)) {
    throw new Error(CONTAINS_CODE_MESSAGE);
  }
  return content;
}

/**
 * Answers a short student follow-up question (max 100 chars, max 2 turns)
 * about the most recently unlocked hint, strictly constrained by the same
 * `buildStageContext(stage, ctx)` + `NO_CODE_RULE` + `looksLikeCode` guard.
 */
export async function askHintFollowUpStream(
  input: HintFollowUpInput,
  options?: GenerateHintOptions,
): Promise<string> {
  if (options?.signal?.aborted) {
    throw new GenerationAbortedError();
  }
  if (input.history.length >= MAX_FOLLOW_UP_TURNS) {
    throw new Error(`質問は最大${MAX_FOLLOW_UP_TURNS}往復までです。`);
  }
  const sanitizedQuestion = input.question.trim().slice(0, MAX_FOLLOW_UP_QUESTION_CHARS);
  if (!sanitizedQuestion) {
    throw new Error('質問を入力してください。');
  }

  const engine = await loadWebLlmEngine(options?.onProgress, { scope: 'hint' });

  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      options?.onDelta?.('');
    }
    try {
      return await requestFollowUpOnce(engine, input, sanitizedQuestion, attempt, options);
    } catch (err) {
      if (err instanceof GenerationAbortedError) {
        throw err;
      }
      lastError = err;
      if (!(err instanceof Error) || err.message !== CONTAINS_CODE_MESSAGE) {
        throw err;
      }
    }
  }
  throw lastError;
}
