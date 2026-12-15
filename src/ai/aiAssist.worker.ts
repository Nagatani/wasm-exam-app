// Runs the WebLLM engine (model download + inference) off the main thread —
// same reasoning as py.worker.ts. Like the runner workers in src/runner/,
// it is an ES module worker (WebWorkerMLCEngineHandler needs `import`), so
// it must be instantiated with `{ type: 'module' }`.
import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';

let handler: WebWorkerMLCEngineHandler | undefined;

self.onmessage = (msg: MessageEvent) => {
  if (!handler) {
    handler = new WebWorkerMLCEngineHandler();
  }
  handler.onmessage(msg);
};
