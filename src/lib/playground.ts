import type { Language } from '../types/exam';
import { MAX_TASK_FILES, type TaskFile } from '../../shared/taskFiles.js';

// The 自由に試す page's work: the chosen language, the code per language and
// the stdin and input files, kept in this browser per account so a reload doesn't lose it.
// Nothing reaches the server. Wiped on logout like the code backups
// (useLogout), so the next person on a shared PC can't read it.

export const PLAYGROUND_LANGUAGES: Language[] = ['PYTHON', 'JS', 'TS', 'C', 'JAVA'];

export interface PlaygroundState {
  language: Language;
  codes: Partial<Record<Language, string>>;
  input: string;
  // C, Java, Python: in the program's folder when it starts. As typed, so a name may still be unusable.
  files: TaskFile[];
}

const PREFIX = 'wasm-exam-playground:';
const MAX_CODE_CHARS = 200_000;

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

function defaultStore(): KeyValueStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function playgroundKey(userId: string): string {
  return PREFIX + userId;
}

/** `files` with one more; a file of that name is replaced. Line ends become \n, as in a test case's files. */
export function addFile(files: readonly TaskFile[], name: string, text: string): TaskFile[] {
  const added = { name, content: text.replace(/\r\n?/g, '\n') };
  const at = files.findIndex((f) => f.name.toLowerCase() === name.toLowerCase());
  return at === -1 ? [...files, added] : files.with(at, added);
}

// A stored value, or null when it's missing or not a state this page wrote.
export function parsePlayground(raw: string | null): PlaygroundState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<PlaygroundState>;
    if (!v || typeof v !== 'object' || !PLAYGROUND_LANGUAGES.includes(v.language as Language)) return null;
    const codes: Partial<Record<Language, string>> = {};
    for (const lang of PLAYGROUND_LANGUAGES) {
      const code = v.codes?.[lang];
      if (typeof code === 'string') codes[lang] = code.slice(0, MAX_CODE_CHARS);
    }
    const files = (Array.isArray(v.files) ? v.files : [])
      .filter((f) => typeof f?.name === 'string' && typeof f.content === 'string')
      .slice(0, MAX_TASK_FILES)
      .map(({ name, content }) => ({ name, content }));
    return { language: v.language as Language, codes, input: typeof v.input === 'string' ? v.input : '', files };
  } catch {
    return null;
  }
}

export function readPlayground(userId: string, store = defaultStore()): PlaygroundState | null {
  try {
    return parsePlayground(store?.getItem(playgroundKey(userId)) ?? null);
  } catch {
    return null;
  }
}

export function writePlayground(userId: string, state: PlaygroundState, store = defaultStore()): void {
  try {
    store?.setItem(playgroundKey(userId), JSON.stringify(state));
  } catch {
    // full or disabled storage: the page still works, it just won't survive a reload
  }
}

// Bumped by every clearPlaygrounds(): a write scheduled before a logout
// (the page's debounced save, flushed when the page unmounts right after the
// logout) checks it and is dropped instead of bringing the work back.
let generation = 0;
export function playgroundGeneration(): number {
  return generation;
}

// Every account's playground in this browser (logout).
export function clearPlaygrounds(store = defaultStore()): void {
  generation += 1;
  if (!store) return;
  try {
    const doomed: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (k?.startsWith(PREFIX)) doomed.push(k);
    }
    doomed.forEach((k) => store.removeItem(k));
  } catch {
    // ignore
  }
}
