// How every student filter compares text: spaces in a name (half- or
// full-width) don't count and ２０２６ is 2026, as in the server's account search.
export function normalizeSearch(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}
