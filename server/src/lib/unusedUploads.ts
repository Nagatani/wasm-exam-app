import fs from 'node:fs/promises';
import path from 'node:path';
import { sql } from './db.ts';
import { isUploadName, UPLOADS_DIR } from './uploads.ts';

export interface UnusedUpload {
  name: string;
  bytes: number;
  modifiedAt: Date;
}

/**
 * Statement images no text refers to any more, at least `days` old (a newer
 * one may belong to a statement still being written). Only files named by the
 * upload route are considered. An image that only an exported file or an
 * unsaved edit refers to can't be recognized.
 */
export async function unusedUploads(days: number): Promise<{ total: number; unused: UnusedUpload[] }> {
  const names = (await fs.readdir(UPLOADS_DIR)).filter(isUploadName);
  const before = Date.now() - days * 24 * 60 * 60 * 1000;
  const old: UnusedUpload[] = [];
  for (const name of names) {
    const stat = await fs.stat(path.join(UPLOADS_DIR, name));
    if (stat.mtimeMs < before) old.push({ name, bytes: stat.size, modifiedAt: stat.mtime });
  }
  // Read after the files, so a text saved meanwhile counts.
  const texts = await sql<{ text: string }[]>`
    SELECT "statementMarkdown" AS text FROM tasks WHERE strpos("statementMarkdown", '/uploads/') > 0
    UNION ALL SELECT "explanationMarkdown" FROM tasks WHERE strpos("explanationMarkdown", '/uploads/') > 0
    UNION ALL SELECT description FROM exams WHERE strpos(description, '/uploads/') > 0
    UNION ALL SELECT body FROM announcements WHERE strpos(body, '/uploads/') > 0`;
  const used = new Set(texts.flatMap(({ text }) => [...text.matchAll(/\/uploads\/([\w-]+\.\w+)/g)].map((m) => m[1]!)));
  return { total: names.length, unused: old.filter((file) => !used.has(file.name)) };
}

export async function deleteUploads(files: readonly UnusedUpload[]): Promise<void> {
  for (const { name } of files) await fs.rm(path.join(UPLOADS_DIR, name), { force: true });
}
