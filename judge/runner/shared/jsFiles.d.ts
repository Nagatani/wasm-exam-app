export declare const MAX_FILE_SYSTEM_BYTES: number;

export interface JsFiles {
  // The synchronous functions of Node.js's `fs` a program may use.
  fs: Record<string, (...args: unknown[]) => unknown>;
  file_names(): string[];
  read_file(name: string): Uint8Array | undefined;
}

export declare function createJsFiles(given?: readonly { name: string; content: string }[]): JsFiles;
