// What lets a long real-model evaluation (aiEvalRunner.ts) survive the
// computer sleeping: the report saved after every record so a reloaded page
// can continue where it stopped, the keys that tell which runs are done, and
// a watcher that notices the sleep itself. After a sleep WebGPU has usually
// lost its device — WebLLM then disposes the engine, so the run in progress
// fails or never answers — and the browser runners' time limits have run out
// in the meantime. Pure (the clock, timers and storage are injected), so it
// can be unit-tested.
import type { HintStage } from '../aiHintContext.ts';
import type { ModelPresetId } from '../aiModelConfig.ts';
import type { DraftRunRecord, ExplainRunRecord, HintRunRecord, TokenRecord } from './evalScoring.ts';

export interface EvalConfig {
  assistPresetId: ModelPresetId;
  hintPresetId: ModelPresetId;
  // Repetitions of each case (each one is a new sample from the model).
  samples: number;
  suites: { drafts: boolean; hints: boolean; explanations: boolean; tokens: boolean };
  hintStages: HintStage[];
}

export interface EvalReport {
  startedAt: string;
  finishedAt?: string;
  aborted?: boolean;
  // When the run was continued from saved progress (a reload in between).
  resumedAt?: string[];
  // Runs thrown away and started again because the computer slept during them.
  sleepRetries?: number;
  userAgent: string;
  config: EvalConfig;
  models: { assist: string; hint: string };
  drafts: DraftRunRecord[];
  hints: HintRunRecord[];
  explanations: ExplainRunRecord[];
  tokens: Array<TokenRecord & { model: string }>;
}

export const draftKey = (caseId: string, sample: number) => `d:${caseId}:${sample}`;
export const hintKey = (caseId: string, stage: HintStage, sample: number) => `h:${caseId}:${stage}:${sample}`;
export const explainKey = (caseId: string, sample: number) => `e:${caseId}:${sample}`;
export const tokenKey = (model: string, id: string) => `t:${model}:${id}`;

// The runs a report already holds, so a continued run skips them.
export function completedKeys(report: EvalReport): Set<string> {
  return new Set([
    ...report.drafts.map((r) => draftKey(r.caseId, r.sample)),
    ...report.hints.map((r) => hintKey(r.caseId, r.stage, r.sample)),
    ...report.explanations.map((r) => explainKey(r.caseId, r.sample)),
    ...report.tokens.map((r) => tokenKey(r.model, r.id)),
  ]);
}

export const PROGRESS_STORAGE_KEY = 'wasm-exam:ai-eval-progress';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

// A saved report, or null when there is none or it isn't one (another
// version's shape, a hand edit).
export function parseSavedReport(text: string | null): EvalReport | null {
  if (!text) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(value) || typeof value.startedAt !== 'string') return null;
  const { config, models } = value;
  if (!isObject(config) || !isObject(config.suites) || !Array.isArray(config.hintStages)) return null;
  if (typeof config.samples !== 'number' || typeof config.assistPresetId !== 'string') return null;
  if (typeof config.hintPresetId !== 'string') return null;
  if (!isObject(models) || typeof models.assist !== 'string' || typeof models.hint !== 'string') return null;
  if (!['drafts', 'hints', 'explanations', 'tokens'].every((k) => Array.isArray(value[k]))) return null;
  return value as unknown as EvalReport;
}

export function loadProgress(storage: Storage): EvalReport | null {
  try {
    return parseSavedReport(storage.getItem(PROGRESS_STORAGE_KEY));
  } catch {
    return null;
  }
}

// False when the browser refused it (storage full or disabled): the run
// goes on, it just can't be continued after a reload.
export function saveProgress(storage: Storage, report: EvalReport): boolean {
  try {
    storage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(report));
    return true;
  } catch {
    return false;
  }
}

export function clearProgress(storage: Storage): void {
  try {
    storage.removeItem(PROGRESS_STORAGE_KEY);
  } catch {
    /* nothing to clear */
  }
}

export class SleptError extends Error {
  constructor() {
    super('計測中にコンピューターがスリープしました。');
    this.name = 'SleptError';
  }
}

export interface SleepWatcherDeps {
  now: () => number;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
}

// A heartbeat on the wall clock: timers don't run while the computer
// sleeps, so a beat that comes much later than the last one means it slept.
// The gap is far above a hidden tab's timer throttling (about a minute).
export const SLEEP_GAP_MS = 3 * 60 * 1000;
const BEAT_MS = 5000;

export class SleepWatcher {
  private last: number;
  private sleeps = 0;
  private readonly handle: unknown;
  private readonly listeners = new Set<() => void>();
  private readonly deps: SleepWatcherDeps;

  constructor(deps: SleepWatcherDeps) {
    this.deps = deps;
    this.last = deps.now();
    this.handle = deps.setInterval(() => this.check(), BEAT_MS);
  }

  // The number of sleeps noticed so far, checking the clock now (an error
  // that the sleep caused can arrive before the next beat).
  check(): number {
    const now = this.deps.now();
    if (now - this.last > SLEEP_GAP_MS) {
      this.sleeps += 1;
      for (const listener of [...this.listeners]) listener();
    }
    this.last = now;
    return this.sleeps;
  }

  // Run `task`; if the computer sleeps meanwhile, reject with SleptError —
  // as soon as the sleep is noticed, since the task may never settle (the
  // engine's worker is gone) — even when the task itself finished, because
  // what it measured across the sleep (a time limit, a lost GPU) isn't the
  // model's doing.
  run<T>(task: Promise<T>): Promise<T> {
    const before = this.check();
    return new Promise<T>((resolve, reject) => {
      const onSleep = () => {
        this.listeners.delete(onSleep);
        reject(new SleptError());
      };
      this.listeners.add(onSleep);
      task.then(
        (value) => {
          this.listeners.delete(onSleep);
          if (this.check() !== before) reject(new SleptError());
          else resolve(value);
        },
        (err: unknown) => {
          this.listeners.delete(onSleep);
          reject(this.check() !== before ? new SleptError() : err);
        },
      );
    });
  }

  stop(): void {
    this.deps.clearInterval(this.handle);
    this.listeners.clear();
  }
}
