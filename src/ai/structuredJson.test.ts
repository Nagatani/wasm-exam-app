import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { estimateTokens, promptBudget, PromptTooLongError } from './promptBudget.ts';
import {
  GenerationAbortedError,
  requestStructuredJsonWith,
  stripMarkdownCodeFence,
  TRUNCATED_REPLY_MESSAGE,
  TRUNCATION_NOTE,
  withTruncationNote,
  type ChatMessage,
  type StructuredJsonEngine,
} from './structuredJson.ts';

// A stand-in engine that answers with the given contents in turn and records
// what it was asked.
function fakeEngine(replies: Array<string | { content: string; finish_reason: string }>) {
  const calls: Array<{ messages: ChatMessage[]; extra_body?: unknown; max_tokens: number }> = [];
  const engine: StructuredJsonEngine = {
    chat: {
      completions: {
        async create(request) {
          calls.push({ messages: request.messages, extra_body: request.extra_body, max_tokens: request.max_tokens });
          const next = replies.shift();
          if (next === undefined) throw new Error('no more replies');
          const reply = typeof next === 'string' ? { content: next, finish_reason: 'stop' } : next;
          return { choices: [{ finish_reason: reply.finish_reason, message: { content: reply.content } }] };
        },
      },
    },
  };
  return { engine, calls };
}

const isAnswer = (v: unknown): v is { answer: number } =>
  typeof v === 'object' && v !== null && typeof (v as { answer?: unknown }).answer === 'number';

const base = { system: 'sys', user: 'question', schema: '{}', validate: isAnswer, maxTokens: 256 };

describe('stripMarkdownCodeFence', () => {
  it('unwraps a whole-response fence, with or without the json tag', () => {
    assert.equal(stripMarkdownCodeFence('```json\n{"a":1}\n```'), '{"a":1}');
    assert.equal(stripMarkdownCodeFence('  ```\n{"a":1}\n```  '), '{"a":1}');
    assert.equal(stripMarkdownCodeFence('```JSON {"a":1} ```'), '{"a":1}');
  });

  it('takes the first fenced block out of surrounding prose', () => {
    assert.equal(stripMarkdownCodeFence('はい。\n```json\n{"a":1}\n```\n以上です。'), '{"a":1}');
  });

  it('leaves text without a fence as is (trimmed)', () => {
    assert.equal(stripMarkdownCodeFence('  {"a":1} '), '{"a":1}');
  });
});

describe('requestStructuredJsonWith', () => {
  it('returns valid JSON on the first try, with the token cap and extra body passed through', async () => {
    const { engine, calls } = fakeEngine(['{"answer": 42}']);
    let begun = 0;
    let ended = 0;
    const result = await requestStructuredJsonWith(
      { ...base, engine },
      { extraBody: { enable_thinking: false }, onBegin: () => begun++, onEnd: () => ended++ },
    );
    assert.deepEqual(result, { answer: 42 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].max_tokens, 256);
    assert.deepEqual(calls[0].extra_body, { enable_thinking: false });
    assert.deepEqual([begun, ended], [1, 1]);
  });

  it('falls back to the fenced block, and drops a thinking block first', async () => {
    const { engine } = fakeEngine(['<think>考え中</think>\n```json\n{"answer": 1}\n```']);
    assert.deepEqual(await requestStructuredJsonWith({ ...base, engine }), { answer: 1 });
  });

  it('retries with feedback after unparsable output', async () => {
    const { engine, calls } = fakeEngine(['not json', '{"answer": 2}']);
    assert.deepEqual(await requestStructuredJsonWith({ ...base, engine }), { answer: 2 });
    assert.equal(calls.length, 2);
    const retry = calls[1].messages;
    assert.equal(retry.length, 4);
    assert.deepEqual(retry[2], { role: 'assistant', content: 'not json' });
    assert.match(retry[3].content, /有効なJSONとして解析できませんでした/);
  });

  it('retries with schema feedback when validation fails, then gives up with the validation message', async () => {
    const { engine, calls } = fakeEngine(['{"answer": "x"}', '{"other": 1}']);
    await assert.rejects(
      requestStructuredJsonWith({ ...base, engine, validationErrorMessage: '形式エラー' }),
      { message: '形式エラー' },
    );
    assert.equal(calls.length, 2); // initial + maxRetries (1)
    assert.match(calls[1].messages[3].content, /スキーマと一致しませんでした/);
  });

  it('reports the parse message when the last try was unparsable; maxRetries bounds the calls', async () => {
    const { engine, calls } = fakeEngine(['x', 'y', 'z']);
    await assert.rejects(requestStructuredJsonWith({ ...base, engine, maxRetries: 2, parseErrorMessage: '解析エラー' }), {
      message: '解析エラー',
    });
    assert.equal(calls.length, 3);
  });

  it('an abort before the call or a model-side abort ends with GenerationAbortedError', async () => {
    const controller = new AbortController();
    controller.abort();
    const before = fakeEngine(['{"answer": 1}']);
    await assert.rejects(
      requestStructuredJsonWith({ ...base, engine: before.engine, signal: controller.signal }),
      GenerationAbortedError,
    );
    assert.equal(before.calls.length, 0);

    const modelAbort = fakeEngine([{ content: '', finish_reason: 'abort' }]);
    await assert.rejects(requestStructuredJsonWith({ ...base, engine: modelAbort.engine }), GenerationAbortedError);
  });

  it('an engine error is rethrown as is (onEnd still runs), or as an abort if the signal fired', async () => {
    let ended = 0;
    const failing: StructuredJsonEngine = {
      chat: { completions: { create: async () => Promise.reject(new Error('gpu lost')) } },
    };
    await assert.rejects(requestStructuredJsonWith({ ...base, engine: failing }, { onEnd: () => ended++ }), {
      message: 'gpu lost',
    });
    assert.equal(ended, 1);

    const controller = new AbortController();
    const abortedMidway: StructuredJsonEngine = {
      chat: {
        completions: {
          create: async () => {
            controller.abort();
            throw new Error('interrupted');
          },
        },
      },
    };
    await assert.rejects(
      requestStructuredJsonWith({ ...base, engine: abortedMidway, signal: controller.signal }),
      GenerationAbortedError,
    );
  });

  it('a reply cut off at max_tokens is retried without it, asking for a shorter one', async () => {
    const { engine, calls } = fakeEngine([
      { content: '{"answer": 4', finish_reason: 'length' },
      '{"answer": 42}',
    ]);
    assert.deepEqual(await requestStructuredJsonWith({ ...base, engine }), { answer: 42 });
    assert.equal(calls.length, 2);
    // No assistant turn with the cut-off reply; the feedback is in the user turn.
    assert.deepEqual(calls[1].messages.map((m) => m.role), ['system', 'user']);
    assert.match(calls[1].messages[1].content, /^question\n\n（注意）直前の出力は.*途中で切れました/s);
  });

  it('even a parsable reply cut off at max_tokens is not accepted', async () => {
    const { engine } = fakeEngine([
      { content: '{"answer": 4}', finish_reason: 'length' },
      { content: '{"answer": 4}', finish_reason: 'length' },
    ]);
    await assert.rejects(requestStructuredJsonWith({ ...base, engine }), { message: TRUNCATED_REPLY_MESSAGE });
  });

  it('the previous reply goes back only as far as the context window allows', async () => {
    const huge = `{"answer": "${'あ'.repeat(5000)}"}`;
    const maxTokens = 2048;
    const { engine, calls } = fakeEngine([huge, '{"answer": 1}']);
    await requestStructuredJsonWith({ ...base, engine, maxTokens });
    const total = calls[1].messages.reduce((n, m) => n + estimateTokens(m.content), 0);
    assert.ok(total <= promptBudget(maxTokens), String(total));
    assert.equal(calls[1].messages[2].role, 'assistant');
  });

  it("WebLLM's context-window error becomes PromptTooLongError", async () => {
    const engine: StructuredJsonEngine = {
      chat: {
        completions: {
          async create() {
            const err = new Error('Prompt tokens exceed context window size: number of prompt tokens: 5000');
            err.name = 'ContextWindowSizeExceededError';
            throw err;
          },
        },
      },
    };
    await assert.rejects(requestStructuredJsonWith({ ...base, engine }), PromptTooLongError);
  });

  it('withTruncationNote marks a streamed reply that was cut off', () => {
    assert.equal(withTruncationNote('途中まで'), `途中まで${TRUNCATION_NOTE}`);
  });
});
