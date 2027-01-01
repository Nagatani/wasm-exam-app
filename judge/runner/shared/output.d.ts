export declare const OUTPUT_LIMIT_BYTES: number;
export declare const OUTPUT_TRUNCATED_MARKER: string;
export declare const OUTPUT_LIMIT_MESSAGE: string;
export declare function outputBytes(text: string): number;
export declare function isOutputOverLimit(text: string): boolean;
export declare function storableText(text: string): string;
export declare function capOutput(text: string): string;
export declare function producedFile(name: string, bytes: Uint8Array | undefined): { name: string; content: string | null };
