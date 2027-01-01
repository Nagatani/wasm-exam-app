// Compiles C with the pinned clang package (.webc, ~110MB) in its own Web
// Worker with its own @wasmer/sdk client, so the page never freezes and
// cRunner.ts can terminate() it — and every thread worker the SDK started for
// it — if a compile hangs.
//
// The source goes in on stdin and the program comes out on stdout
// (`clang -x c - -o -`), so nothing is written to a file system.
// `#line 1 "main.c"` makes the diagnostics, __FILE__ and assert() say main.c,
// as on the judge, which compiles a file of that name.
//
// The lines before it make relative paths work: the test case's files lie in
// /workspace (cRun.worker.ts; the SDK gives no other place), where the program
// starts, but its libc believes it is in "/". So its own record of the current
// folder is set before main(). Nothing is called then, since a student may have
// written their own strlen() or realloc(); chdir() is only linked in, as libc
// ignores the record without it.
import type { Package, Wasmer } from '@wasmer/sdk';
import { C_COMPILE_FLAGS } from '../../judge/runner/shared/limits.js';
import { CLANG_WEBC_SHA256 } from './runtimeVersions.js';
import { C_WORK_DIR, createWasmer } from './wasmerSdk';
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

interface Clang {
  wasmer: Wasmer;
  pkg: Package;
}

let clangPromise: Promise<Clang> | null = null;

function loadClang(webcUrl: string): Promise<Clang> {
  clangPromise ??= (async () => {
    const wasmer = await createWasmer();
    const { bytes } = await loadVerifiedWebc(webcUrl, CLANG_WEBC_SHA256, {
      fetch: (url) => fetch(url),
      openCache: async () => (typeof caches === 'undefined' ? null : caches.open(RUNTIME_CACHE_NAME)),
    });
    const pkg = await wasmer.packages.load(bytes);
    if (!pkg.entrypoint) throw new Error('clang パッケージにエントリーポイントが見つかりません。');
    return { wasmer, pkg };
  })();
  return clangPromise;
}

// Far more than any student program; the SDK cuts the output past it.
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

const PROLOGUE = `extern char *__wasilibc_cwd;
extern int __workspace_chdir(const char *) __asm__("chdir");
__attribute__((used)) static int (*const __workspace_link)(const char *) = __workspace_chdir;
__attribute__((constructor)) static void __workspace_enter(void) { __wasilibc_cwd = "${C_WORK_DIR}"; }
#line 1 "main.c"
`;

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];

self.onmessage = async (e: MessageEvent<CompileRequest>) => {
  const msg = e.data;
  let clang: Clang;
  try {
    clang = await loadClang(msg.webcUrl);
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
  const sandbox = await clang.wasmer.sandboxes.create({ packages: [clang.pkg] });
  const output = await sandbox
    .command(clang.pkg, ['-x', 'c', '-', '-o', '-', ...C_COMPILE_FLAGS])
    .run({ stdin: PROLOGUE + msg.source, check: false, outputBytes: MAX_OUTPUT_BYTES });
  const bytes = output.stdout.bytes;
  const stderr = output.stderr.text();
  const isWasm = bytes.length >= 4 && WASM_MAGIC.every((b, i) => bytes[i] === b);
  const ok = output.ok && isWasm;
  // A copy of exactly the program's bytes, transferred (not cloned) back.
  const wasm = ok ? bytes.slice() : null;
  const reply: CompileReply = {
    id: msg.id,
    ok,
    wasm,
    stderr: output.ok && !isWasm ? `${stderr}\nコンパイル結果を取得できませんでした。` : stderr,
    exitCode: output.exitCode,
  };
  self.postMessage(reply, { transfer: wasm ? [wasm.buffer] : [] });
  await sandbox.close();
};
