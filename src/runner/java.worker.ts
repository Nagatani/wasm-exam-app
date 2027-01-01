import init, { DemitasseSession } from 'demitasse-wasm';
import wasmUrl from 'demitasse-wasm/demitasse_wasm_bg.wasm?url';
import { JAVA_FILE_NAME, JAVA_LOCALE } from './javaResult.ts';
import { collectWrittenFiles, readProducedFile } from './writtenFiles.ts';
import type { TaskFile } from '../../shared/taskFiles.js';

// Java for the browser's 実行 / 自由入力で実行: Demitasse (a Java 25 subset
// compiler + VM in wasm, ~2MB, bundled under /assets — no CDN) in a module
// worker. javaRunner.ts reuses it across test cases and terminate()s it on
// its wall-clock limit (Demitasse's own step limit is set high, so the wall
// clock is what stops a long run, as for the other browser languages).
// Grading never comes through here: it runs on the judge's JDK 25.

interface RunMessage {
  id: number;
  op: 'prepare' | 'run';
  source?: string;
  stdin?: string;
  files?: readonly TaskFile[];
  collect?: readonly string[];
  limits?: { maxSteps: number; maxCallDepth: number; maxOutputBytes: number };
}

let ready: Promise<unknown> | null = null;
function load() {
  if (!ready) {
    ready = init({ module_or_path: wasmUrl });
    // A failed load must be retryable by a fresh worker; this one is reset.
    ready.catch(() => {});
  }
  return ready;
}

self.onmessage = async (e: MessageEvent<RunMessage>) => {
  const msg = e.data;
  try {
    await load();
  } catch (err) {
    self.postMessage({ id: msg.id, fatal: true, error: String(err) });
    return;
  }
  if (msg.op === 'prepare') {
    self.postMessage({ id: msg.id, ok: true });
    return;
  }
  const session = DemitasseSession.from_files([JAVA_FILE_NAME], [msg.source ?? ''], 0, 1);
  try {
    const limits = msg.limits;
    if (limits) session.set_limits(BigInt(limits.maxSteps), limits.maxCallDepth, 0, limits.maxOutputBytes);
    session.set_locale(JAVA_LOCALE);
    const given = (msg.files ?? []).map((f) => ({ name: f.name, bytes: new TextEncoder().encode(f.content) }));
    for (const { name, bytes } of given) {
      if (!session.write_file(name, bytes)) throw new Error(`could not place ${name}`);
    }
    const reply: unknown = JSON.parse(session.run_with_stdin(msg.stdin ?? ''));
    self.postMessage({
      id: msg.id,
      reply,
      files: collectWrittenFiles(session, given),
      produced: msg.collect?.map((name) => readProducedFile(session, name)),
    });
  } catch (err) {
    // A trap inside Demitasse: the worker's state can't be trusted any more.
    self.postMessage({ id: msg.id, fatal: true, error: String(err) });
  } finally {
    try {
      session.free();
    } catch {
      // Already broken by the trap above.
    }
  }
};
