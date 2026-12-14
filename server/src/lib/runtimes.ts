import path from 'node:path';

// Self-hosted copies of the browser runtimes (Pyodide, Monaco, clang), written
// by scripts/fetch-runtimes.mjs and used when the frontend is built with
// VITE_RUNTIMES_BASE_URL=/runtimes. Optional: if the directory is missing or
// empty, every /runtimes/* request is simply a 404 and a frontend built
// without that variable never asks. Same depth-symmetric default as
// UPLOADS_DIR (server/src and server/dist are at the same depth).
export const RUNTIMES_DIR = process.env.RUNTIMES_DIR
  ? path.resolve(process.env.RUNTIMES_DIR)
  : path.resolve(import.meta.dirname, '../../runtimes');

export const RUNTIMES_URL_PREFIX = '/runtimes';
