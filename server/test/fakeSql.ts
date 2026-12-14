// A stand-in for lib/db.ts's `sql` in unit tests (mock.module): every query
// goes to `handler` with its text (parameters as `$`) and values; whatever
// the handler returns (rows, or `{ count }`) is the result.
export function fakeSql(handler: (query: string, values: unknown[]) => unknown) {
  return async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const result = await handler(strings.join('$').replace(/\s+/g, ' ').trim(), values);
    return Array.isArray(result) ? Object.assign(result, { count: result.length }) : result;
  };
}
