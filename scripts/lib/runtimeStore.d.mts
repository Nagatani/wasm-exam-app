export interface RuntimeFiles {
  state: 'ok' | 'missing' | 'damaged';
  files: number;
  bytes: number;
}
export declare function runtimeStore(outDir: string): {
  inspect(path: string, sums?: Record<string, string>): Promise<RuntimeFiles>;
  install(path: string, fill: (staging: string) => void | Promise<void>): Promise<void>;
};
