import path from 'node:path';

/**
 * The frontend's production build. server/src and server/dist sit at the same
 * depth under server/, so the default is the repo root's dist/ either way.
 * Read on each call, so tests can set CLIENT_DIST_PATH.
 */
export function clientDistPath(): string {
  return process.env.CLIENT_DIST_PATH
    ? path.resolve(process.env.CLIENT_DIST_PATH)
    : path.resolve(import.meta.dirname, '../../../dist');
}
