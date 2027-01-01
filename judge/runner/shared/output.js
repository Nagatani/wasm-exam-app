// A program's standard output is kept up to OUTPUT_LIMIT_BYTES (UTF-8) per
// test case — the browser runners, the judge (Judge.java's MAX_STREAM_BYTES,
// checked by runtimeParity.test) and the app server all apply this one rule:
// output past the limit is cut with OUTPUT_TRUNCATED_MARKER appended, and
// such an output is a runtime error ("出力が多すぎます"), never compared.
// Without it the judge cut the output while the browser kept all of it, so a
// long correct output was AC in the preview and WA in grading.

export const OUTPUT_LIMIT_BYTES = 64 * 1024;
export const OUTPUT_TRUNCATED_MARKER = '\n...[出力が長いため以降を省略しました]';
export const OUTPUT_LIMIT_MESSAGE = `出力が多すぎます（1つのテストケースにつき ${OUTPUT_LIMIT_BYTES / 1024}KB まで）。`;

const encoder = new TextEncoder();

// Characters PostgreSQL can't store, shown as visible ones: a NUL (C's
// putchar(0)) as ␀, half a surrogate pair (one `s[i]` of an emoji in
// JavaScript) as �. Applied before judging, so what is compared, stored and
// shown is the same text everywhere.
export function storableText(text) {
  return text.replace(/\0/g, '\u2400').replace(/\p{Surrogate}/gu, '\ufffd');
}

export function outputBytes(text) {
  return encoder.encode(text).length;
}

// Over the limit — including an output already cut by capOutput (the marker
// takes it past the limit).
export function isOutputOverLimit(text) {
  // (A UTF-16 code unit is at most 3 UTF-8 bytes, so short texts skip encoding.)
  return text.length > OUTPUT_LIMIT_BYTES / 3 && outputBytes(text) > OUTPUT_LIMIT_BYTES;
}

/** A file a program should have written (shared/taskFiles.js), as UTF-8 text up to the limit; no bytes = not written. */
export function producedFile(name, bytes) {
  if (!bytes) return { name, content: null };
  // A little more than the limit, so that a longer file is still seen as one.
  const start = bytes.subarray(0, OUTPUT_LIMIT_BYTES + 4);
  return { name, content: capOutput(new TextDecoder('utf-8', { ignoreBOM: true }).decode(start)) };
}

// An output as storable text, cut to the limit (on a UTF-8 boundary) and marked.
export function capOutput(output) {
  const text = storableText(output);
  if (!isOutputOverLimit(text)) return text;
  const bytes = encoder.encode(text);
  let end = OUTPUT_LIMIT_BYTES;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--; // don't split a character
  return new TextDecoder().decode(bytes.subarray(0, end)) + OUTPUT_TRUNCATED_MARKER;
}
