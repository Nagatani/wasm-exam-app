// Runs one compiled C program (WASI .wasm) per message, in its own Web Worker
// with its own @wasmer/sdk client. This exists so a runaway program can be
// killed for certain: on timeout the main thread terminate()s this whole
// worker — and with it the SDK's thread workers (see runCompiledC in
// cRunner.ts). Compilation has its own worker, cCompile.worker.ts.
import type { Wasmer } from '@wasmer/sdk';
import { OUTPUT_LIMIT_BYTES } from '../../judge/runner/shared/output.js';
import { trapMessage } from './cExit';
import { createWasmer } from './wasmerSdk';

let wasmerPromise: Promise<Wasmer> | null = null;

// What is kept of each stream. Past the shared output limit, so the caller
// (clientRunner.ts) still sees that the program went over it; the rest is read
// and dropped, so endless printing ends at the time limit.
const MAX_OUTPUT_BYTES = 4 * OUTPUT_LIMIT_BYTES;

interface RunRequest {
  id: number;
  wasmBinary: Uint8Array;
  stdin: string;
}

async function collect(stream: AsyncIterable<Uint8Array>): Promise<string> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      if (size < MAX_OUTPUT_BYTES) chunks.push(chunk.slice());
      size += chunk.length;
    }
  } catch {
    // The stream ends with an error when the program trapped.
  }
  return new Blob(chunks).text();
}

self.onmessage = async (e: MessageEvent<RunRequest>) => {
  const { id, wasmBinary, stdin } = e.data;
  try {
    wasmerPromise ??= createWasmer();
    const wasmer = await wasmerPromise;
    const program = await wasmer.packages.load(wasmBinary);
    const sandbox = await wasmer.sandboxes.create({ packages: [program] });
    // The time limit starts now: the SDK init and module load above can take
    // seconds on a slow PC and must not count against the program.
    self.postMessage({ id, started: true });
    const process = await sandbox.command(program).spawn({ stdin: 'pipe' });
    const stdout = collect(process.stdout!);
    const stderr = collect(process.stderr!);
    // Not awaited: a program that doesn't read all of its input may end first.
    void process.stdin!.write(stdin).then(() => process.stdin!.close()).catch(() => {});
    let exitCode: number | null = null;
    let trap: string | null = null;
    try {
      exitCode = (await process.wait()).exitCode;
    } catch (err) {
      // A trap (÷0, out of bounds, …) rejects wait() instead of giving an exit
      // code; what the program printed before it is still in the streams.
      trap = trapMessage(err instanceof Error ? err.message : String(err));
      if (trap === null) throw err;
    }
    self.postMessage({
      id,
      ok: trap === null && exitCode === 0,
      stdout: await stdout,
      stderr: await stderr,
      exitCode,
      trap,
    });
    await sandbox.close();
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
