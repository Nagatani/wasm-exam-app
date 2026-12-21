// Compiles C with the pinned clang package (.webc, ~110MB) in its own Web
// Worker with its own @wasmer/sdk instance, so cRunner.ts can terminate() it
// — and every thread the SDK started for it — and start a fresh one.
//
// That is needed because, in the browser, each clang / wasm-ld process run
// through the SDK leaves something behind: after about ten compiles in one
// SDK instance the next one never finishes (measured with @wasmer/sdk 0.10.0
// and clang 16 on Chrome: the 11th to 13th compile in a page hung, a success
// as well as an error; running compiled programs, cRun.worker.ts, doesn't).
// cRunner.ts replaces this worker after a few compiles and on a hang.
//
// The source goes in on stdin and the program comes out on stdout
// (`clang -x c - -o -`), with no directory mounted: with a mounted
// `Directory`, a compile that failed (exit status 1) was reported as finished
// only 20–60 s after clang had printed its diagnostics and closed stderr, so
// a plain syntax error looked like a compile timeout. `#line 1 "main.c"` makes
// the diagnostics, __FILE__ and assert() say main.c, as on the judge, which
// compiles a file of that name.
import { init, Wasmer } from '@wasmer/sdk';
import { C_COMPILE_FLAGS } from '../../judge/runner/shared/limits.js';
import { CLANG_WEBC_SHA256 } from './runtimeVersions.js';
import { loadVerifiedWebc, RUNTIME_CACHE_NAME } from './webcCache';

export type CompileRequest =
  | { id: number; type: 'load'; webcUrl: string }
  | { id: number; type: 'compile'; webcUrl: string; source: string };

export type CompileReply =
  | { id: number; loaded: true }
  // Sent right before clang starts: the compile time limit starts here, so
  // loading the package doesn't count against it.
  | { id: number; started: true }
  | { id: number; ok: boolean; wasm: Uint8Array | null; stderr: string; exitCode: number }
  // The SDK or the package failed to load (not the student's code).
  | { id: number; loadError: string };

let clangPromise: Promise<Wasmer> | null = null;

function loadClang(webcUrl: string): Promise<Wasmer> {
  clangPromise ??= (async () => {
    await init();
    const { bytes } = await loadVerifiedWebc(webcUrl, CLANG_WEBC_SHA256, {
      fetch: (url) => fetch(url),
      openCache: async () => (typeof caches === 'undefined' ? null : caches.open(RUNTIME_CACHE_NAME)),
    });
    return Wasmer.fromFile(bytes);
  })();
  return clangPromise;
}

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];

self.onmessage = async (e: MessageEvent<CompileRequest>) => {
  const msg = e.data;
  let clang: Wasmer;
  try {
    clang = await loadClang(msg.webcUrl);
    if (!clang.entrypoint) throw new Error('clang パッケージにエントリーポイントが見つかりません。');
  } catch (err) {
    // cRunner.ts replaces this worker, so the next attempt loads again.
    self.postMessage({ id: msg.id, loadError: err instanceof Error ? err.message : String(err) });
    return;
  }
  if (msg.type === 'load') {
    self.postMessage({ id: msg.id, loaded: true });
    return;
  }

  self.postMessage({ id: msg.id, started: true });
  const instance = await clang.entrypoint.run({
    args: ['-x', 'c', '-', '-o', '-', ...C_COMPILE_FLAGS],
    stdin: `#line 1 "main.c"\n${msg.source}`,
  });
  const output = await instance.wait();
  const bytes = output.stdoutBytes;
  const isWasm = bytes.length >= 4 && WASM_MAGIC.every((b, i) => bytes[i] === b);
  const ok = output.ok && isWasm;
  // A copy of exactly the program's bytes, transferred (not cloned) back.
  const wasm = ok ? bytes.slice() : null;
  const reply: CompileReply = {
    id: msg.id,
    ok,
    wasm,
    stderr: output.ok && !isWasm ? `${output.stderr}\nコンパイル結果を取得できませんでした。` : output.stderr,
    exitCode: output.code,
  };
  self.postMessage(reply, { transfer: wasm ? [wasm.buffer] : [] });
};
