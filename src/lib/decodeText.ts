/**
 * A text file's content. UTF-8, or else Shift_JIS: what Excel on a Japanese
 * Windows writes when a CSV is saved as 「CSV（コンマ区切り）」.
 */
export function decodeText(bytes: ArrayBuffer | Uint8Array): { text: string; shiftJis: boolean } {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), shiftJis: false };
  } catch {
    return { text: new TextDecoder('shift_jis').decode(bytes), shiftJis: true };
  }
}
