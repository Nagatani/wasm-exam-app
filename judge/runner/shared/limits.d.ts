export declare const RUN_TIME_LIMIT_MS: { C: number; JS: number; TS: number; PYTHON: number };
export declare const C_MEMORY_LIMIT_BYTES: number;
export declare const PYTHON_MEMORY_LIMIT_BYTES: number;
export declare const C_COMPILE_FLAGS: string[];
export interface LimitRange {
  default: number;
  min: number;
  max: number;
}
export declare const JAVA_TIME_LIMIT_MS: LimitRange;
export declare const JAVA_MEMORY_LIMIT_MB: LimitRange;
export declare const MAX_CODE_BYTES: number;
export declare const MAX_JUDGE_REQUEST_BYTES: number;
export declare const MAX_TASK_INPUT_BYTES: number;
export declare const PYODIDE_VERSION: string;
