// The @wasmer/sdk client of the C workers (cCompile.worker.ts, cRun.worker.ts).
// The SDK is not bundled: it is served as it is and imported by URL, because it
// starts its own thread workers from files next to its module (vite.config.ts
// wasmerSdk()). Only its types come from the npm package here.
import type * as WasmerSdk from '@wasmer/sdk';

// The folder a sandbox's programs start in, and the only one the SDK lets us
// put files in and read them from.
export const C_WORK_DIR = '/workspace';

export async function createWasmer(): Promise<WasmerSdk.Wasmer> {
  const { Wasmer } = (await import(/* @vite-ignore */ __WASMER_SDK_URL__)) as typeof WasmerSdk;
  // No package cache of its own: clang comes from webcCache.ts, and nothing is
  // ever fetched from the Wasmer registry.
  return Wasmer.create({ cache: false });
}
