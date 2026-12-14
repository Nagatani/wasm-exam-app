// The assertion and mock helpers the server suite uses, on top of node:assert
// (the suite runs on node:test; see test/run.ts). The API is the subset of
// the familiar `expect(x).toBe(y)` style the tests need — no more: add a
// matcher here when a test needs one, rather than reaching for a library.
import assert, { AssertionError } from 'node:assert/strict';
import { inspect } from 'node:util';

// ---------------------------------------------------------------------------
// Asymmetric matchers: expect.any(Date), expect.objectContaining({...}), …
// ---------------------------------------------------------------------------

abstract class Asymmetric {
  abstract matches(actual: unknown): boolean;
  abstract describe(): string;
  [inspect.custom]() {
    return this.describe();
  }
}

class AnyMatcher extends Asymmetric {
  private readonly ctor: unknown;
  constructor(ctor: unknown) {
    super();
    this.ctor = ctor;
  }
  matches(actual: unknown): boolean {
    const c = this.ctor;
    if (c === Number) return typeof actual === 'number' || actual instanceof Number;
    if (c === String) return typeof actual === 'string' || actual instanceof String;
    if (c === Boolean) return typeof actual === 'boolean' || actual instanceof Boolean;
    if (c === BigInt) return typeof actual === 'bigint';
    if (c === Function) return typeof actual === 'function';
    return typeof c === 'function' && actual instanceof c;
  }
  describe(): string {
    return `Any<${(this.ctor as { name?: string }).name ?? '?'}>`;
  }
}

class ObjectContaining extends Asymmetric {
  private readonly expected: Record<string, unknown>;
  constructor(expected: Record<string, unknown>) {
    super();
    this.expected = expected;
  }
  matches(actual: unknown): boolean {
    return isObject(actual) && Object.keys(this.expected).every((k) => k in actual && equals(actual[k], this.expected[k]));
  }
  describe(): string {
    return `ObjectContaining ${inspect(this.expected)}`;
  }
}

class ArrayContaining extends Asymmetric {
  private readonly expected: unknown[];
  constructor(expected: unknown[]) {
    super();
    this.expected = expected;
  }
  matches(actual: unknown): boolean {
    return Array.isArray(actual) && this.expected.every((e) => actual.some((a) => equals(a, e)));
  }
  describe(): string {
    return `ArrayContaining ${inspect(this.expected)}`;
  }
}

// ---------------------------------------------------------------------------
// Equality
// ---------------------------------------------------------------------------

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

// Recursive equality as `toEqual` means it: asymmetric matchers anywhere in
// `expected`, and a property whose value is undefined counts as absent.
export function equals(actual: unknown, expected: unknown): boolean {
  if (expected instanceof Asymmetric) return expected.matches(actual);
  if (Object.is(actual, expected)) return true;
  if (!isObject(actual) || !isObject(expected)) return false;
  if (actual instanceof Date || expected instanceof Date) {
    return actual instanceof Date && expected instanceof Date && actual.getTime() === expected.getTime();
  }
  if (actual instanceof RegExp || expected instanceof RegExp) {
    return actual instanceof RegExp && expected instanceof RegExp && String(actual) === String(expected);
  }
  if (Array.isArray(actual) !== Array.isArray(expected)) return false;
  if (Array.isArray(actual) && Array.isArray(expected)) {
    return actual.length === expected.length && actual.every((a, i) => equals(a, expected[i]));
  }
  if (actual instanceof Map || actual instanceof Set || expected instanceof Map || expected instanceof Set) {
    return equals([...(actual as unknown as Iterable<unknown>)], [...(expected as unknown as Iterable<unknown>)]);
  }
  const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
  for (const k of keys) {
    if (!equals(actual[k], expected[k])) return false;
  }
  return true;
}

// `toMatchObject`: every property of `expected` (recursively) is present and
// equal in `actual`; extra properties of `actual` are ignored. Arrays match
// element by element and must have the same length.
function matchesObject(actual: unknown, expected: unknown): boolean {
  if (expected instanceof Asymmetric) return expected.matches(actual);
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => matchesObject(actual[i], e));
  }
  if (isObject(expected) && !(expected instanceof Date) && !(expected instanceof RegExp)) {
    return (
      isObject(actual) &&
      Object.keys(expected).every((k) => (k in actual || expected[k] === undefined) && matchesObject(actual[k], expected[k]))
    );
  }
  return equals(actual, expected);
}

function fail(message: string, actual: unknown, expected: unknown, operator: string): never {
  throw new AssertionError({ message, actual, expected, operator });
}

function show(v: unknown): string {
  return inspect(v, { depth: 6, breakLength: 100 });
}

// ---------------------------------------------------------------------------
// Mock functions
// ---------------------------------------------------------------------------

type AnyFn = (...args: any[]) => any;

export interface MockFn<F extends AnyFn = AnyFn> {
  (...args: Parameters<F>): ReturnType<F>;
  mock: { calls: Parameters<F>[] };
  mockImplementation(impl: F): MockFn<F>;
  mockImplementationOnce(impl: F): MockFn<F>;
  mockReturnValue(value: ReturnType<F>): MockFn<F>;
  mockResolvedValue(value: Awaited<ReturnType<F>>): MockFn<F>;
  mockResolvedValueOnce(value: Awaited<ReturnType<F>>): MockFn<F>;
  mockRejectedValueOnce(error: unknown): MockFn<F>;
  // Forgets the recorded calls (implementations stay).
  mockClear(): MockFn<F>;
  // Forgets the recorded calls and every implementation.
  mockReset(): MockFn<F>;
  // Only for a spyOn(): puts the original method back.
  mockRestore(): void;
}

const MOCK_MARK = Symbol('mockFn');

export function fn<F extends AnyFn = AnyFn>(impl?: F): MockFn<F> {
  let base: AnyFn | undefined = impl;
  let once: AnyFn[] = [];
  const mockFn = function (this: unknown, ...args: unknown[]) {
    mockFn.mock.calls.push(args as Parameters<F>);
    const next = once.shift() ?? base;
    return next ? next.apply(this, args) : undefined;
  } as unknown as MockFn<F>;
  Object.defineProperty(mockFn, MOCK_MARK, { value: true });
  mockFn.mock = { calls: [] };
  mockFn.mockImplementation = (f) => ((base = f), mockFn);
  mockFn.mockImplementationOnce = (f) => (once.push(f), mockFn);
  mockFn.mockReturnValue = (v) => mockFn.mockImplementation((() => v) as F);
  mockFn.mockResolvedValue = (v) => mockFn.mockImplementation((async () => v) as F);
  mockFn.mockResolvedValueOnce = (v) => mockFn.mockImplementationOnce((async () => v) as F);
  mockFn.mockRejectedValueOnce = (e) =>
    mockFn.mockImplementationOnce((async () => {
      throw e;
    }) as F);
  mockFn.mockClear = () => {
    mockFn.mock.calls = [];
    return mockFn;
  };
  mockFn.mockReset = () => {
    mockFn.mock.calls = [];
    base = impl;
    once = [];
    return mockFn;
  };
  mockFn.mockRestore = () => {};
  return mockFn;
}

// Replaces obj[key] with a mock that calls through to the original until
// given an implementation; mockRestore() puts the original back.
export function spyOn<T extends object, K extends keyof T>(obj: T, key: K): MockFn<Extract<T[K], AnyFn>> {
  const original = obj[key] as AnyFn;
  const spy = fn(original) as MockFn<Extract<T[K], AnyFn>>;
  obj[key] = spy as T[K];
  spy.mockRestore = () => {
    obj[key] = original as T[K];
  };
  return spy;
}

function calls(received: unknown): unknown[][] {
  if (typeof received !== 'function' || !(MOCK_MARK in received)) {
    fail(`expected a mock function (fn() / spyOn()), got ${show(received)}`, received, 'mock function', 'mock');
  }
  return (received as unknown as MockFn).mock.calls;
}

// ---------------------------------------------------------------------------
// expect()
// ---------------------------------------------------------------------------

interface Matchers<R> {
  toBe(expected: unknown): R;
  toEqual(expected: unknown): R;
  toMatchObject(expected: unknown): R;
  toContain(item: unknown): R;
  toContainEqual(item: unknown): R;
  toHaveLength(length: number): R;
  toHaveProperty(key: string): R;
  toBeNull(): R;
  toBeUndefined(): R;
  toBeDefined(): R;
  toBeTruthy(): R;
  toBeGreaterThan(n: number): R;
  toBeGreaterThanOrEqual(n: number): R;
  toBeLessThan(n: number): R;
  toBeLessThanOrEqual(n: number): R;
  toMatch(pattern: RegExp | string): R;
  toBeInstanceOf(ctor: abstract new (...args: never[]) => unknown): R;
  toSatisfy(predicate: (value: any) => boolean): R;
  toThrow(expected?: string | RegExp | Error): R;
  toHaveBeenCalled(): R;
  toHaveBeenCalledOnce(): R;
  toHaveBeenCalledTimes(n: number): R;
  toHaveBeenCalledWith(...args: unknown[]): R;
}

type Check = (actual: unknown) => { pass: boolean; message: string; expected?: unknown };

const CHECKS: Record<keyof Matchers<unknown>, (...args: any[]) => Check> = {
  toBe: (expected) => (actual) => ({ pass: Object.is(actual, expected), expected, message: `${show(actual)} to be ${show(expected)}` }),
  toEqual: (expected) => (actual) => ({ pass: equals(actual, expected), expected, message: `${show(actual)} to equal ${show(expected)}` }),
  toMatchObject: (expected) => (actual) => ({
    pass: matchesObject(actual, expected),
    expected,
    message: `${show(actual)} to match object ${show(expected)}`,
  }),
  toContain: (item) => (actual) => ({
    pass: typeof actual === 'string' ? actual.includes(item as string) : Array.isArray(actual) && actual.includes(item),
    expected: item,
    message: `${show(actual)} to contain ${show(item)}`,
  }),
  toContainEqual: (item) => (actual) => ({
    pass: Array.isArray(actual) && actual.some((a) => equals(a, item)),
    expected: item,
    message: `${show(actual)} to contain an element equal to ${show(item)}`,
  }),
  toHaveLength: (length) => (actual) => ({
    pass: (actual as { length?: unknown })?.length === length,
    expected: length,
    message: `${show(actual)} to have length ${length}`,
  }),
  toHaveProperty: (key) => (actual) => ({ pass: isObject(actual) && key in actual, message: `${show(actual)} to have property ${key}` }),
  toBeNull: () => (actual) => ({ pass: actual === null, expected: null, message: `${show(actual)} to be null` }),
  toBeUndefined: () => (actual) => ({ pass: actual === undefined, message: `${show(actual)} to be undefined` }),
  toBeDefined: () => (actual) => ({ pass: actual !== undefined, message: `${show(actual)} to be defined` }),
  toBeTruthy: () => (actual) => ({ pass: Boolean(actual), message: `${show(actual)} to be truthy` }),
  toBeGreaterThan: (n) => (actual) => ({ pass: (actual as number) > n, message: `${show(actual)} to be > ${n}` }),
  toBeGreaterThanOrEqual: (n) => (actual) => ({ pass: (actual as number) >= n, message: `${show(actual)} to be >= ${n}` }),
  toBeLessThan: (n) => (actual) => ({ pass: (actual as number) < n, message: `${show(actual)} to be < ${n}` }),
  toBeLessThanOrEqual: (n) => (actual) => ({ pass: (actual as number) <= n, message: `${show(actual)} to be <= ${n}` }),
  toMatch: (pattern) => (actual) => ({
    pass: typeof actual === 'string' && (typeof pattern === 'string' ? actual.includes(pattern) : pattern.test(actual)),
    message: `${show(actual)} to match ${show(pattern)}`,
  }),
  toBeInstanceOf: (ctor) => (actual) => ({ pass: actual instanceof ctor, message: `${show(actual)} to be an instance of ${ctor.name}` }),
  toSatisfy: (predicate) => (actual) => ({ pass: Boolean(predicate(actual)), message: `${show(actual)} to satisfy the predicate` }),
  // Used through .rejects, where `actual` is the rejection reason.
  toThrow: (expected) => (actual) => {
    const message = actual instanceof Error ? actual.message : String(actual);
    const pass =
      expected === undefined ||
      (typeof expected === 'string' && message.includes(expected)) ||
      (expected instanceof RegExp && expected.test(message)) ||
      (expected instanceof Error && message === expected.message);
    return { pass, message: `${show(actual)} to be an error matching ${show(expected)}` };
  },
  toHaveBeenCalled: () => (actual) => ({ pass: calls(actual).length > 0, message: 'the mock to have been called' }),
  toHaveBeenCalledOnce: () => (actual) => ({
    pass: calls(actual).length === 1,
    message: `the mock to have been called once (called ${calls(actual).length} times)`,
  }),
  toHaveBeenCalledTimes: (n) => (actual) => ({
    pass: calls(actual).length === n,
    expected: n,
    message: `the mock to have been called ${n} times (called ${calls(actual).length} times)`,
  }),
  toHaveBeenCalledWith: (...args) => (actual) => ({
    pass: calls(actual).some((c) => equals(c, args)),
    expected: args,
    message: `the mock to have been called with ${show(args)}; calls: ${show(calls(actual))}`,
  }),
};

function run(check: Check, actual: unknown, negate: boolean, name: string, label?: string): void {
  const result = check(actual);
  if (result.pass !== negate) return;
  fail(`${label ? `${label}: ` : ''}expected ${negate ? 'NOT ' : ''}${result.message}`, actual, result.expected, name);
}

function buildMatchers<R>(apply: (check: Check, negate: boolean, name: string) => R, negate: boolean): Matchers<R> {
  const out = {} as Record<string, unknown>;
  for (const [name, make] of Object.entries(CHECKS)) {
    out[name] = (...args: unknown[]) => apply(make(...args), negate, name);
  }
  return out as unknown as Matchers<R>;
}

type Assertion = Matchers<void> & {
  not: Matchers<void>;
  resolves: Matchers<Promise<void>> & { not: Matchers<Promise<void>> };
  rejects: Matchers<Promise<void>> & { not: Matchers<Promise<void>> };
};

function settle(promise: unknown, want: 'resolves' | 'rejects') {
  return (check: Check, negate: boolean, name: string) =>
    Promise.resolve(promise).then(
      (value) => {
        if (want === 'rejects') fail(`expected the promise to reject, but it resolved to ${show(value)}`, value, undefined, name);
        run(check, value, negate, name);
      },
      (reason) => {
        if (want === 'resolves') fail(`expected the promise to resolve, but it rejected with ${show(reason)}`, reason, undefined, name);
        run(check, reason, negate, name);
      },
    );
}

// `label` is prefixed to the failure message (e.g. which row of a table failed).
function expectImpl(actual: unknown, label?: string): Assertion {
  const sync = (check: Check, negate: boolean, name: string) => run(check, actual, negate, name, label);
  return Object.assign(buildMatchers(sync, false), {
    not: buildMatchers(sync, true),
    resolves: Object.assign(buildMatchers(settle(actual, 'resolves'), false), { not: buildMatchers(settle(actual, 'resolves'), true) }),
    rejects: Object.assign(buildMatchers(settle(actual, 'rejects'), false), { not: buildMatchers(settle(actual, 'rejects'), true) }),
  });
}

// Retries `callback` until it stops throwing (or returns a fulfilled
// promise); after `timeout` the last failure is thrown.
export async function waitFor<T>(callback: () => T | Promise<T>, { timeout = 1000, interval = 50 } = {}): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      return await callback();
    } catch (err) {
      if (Date.now() >= deadline) throw err;
      await new Promise((r) => setTimeout(r, interval));
    }
  }
}

// `type` stands in for any value in toEqual / toMatchObject / toHaveBeenCalledWith.
const any = (type: unknown): any => new AnyMatcher(type);
const objectContaining = (expected: Record<string, unknown>): any => new ObjectContaining(expected);
const arrayContaining = (expected: unknown[]): any => new ArrayContaining(expected);

// expect.poll(fn).matcher(x): re-evaluates fn until the matcher passes.
function poll(getValue: () => unknown, options?: { timeout?: number; interval?: number }): Matchers<Promise<void>> {
  return buildMatchers((check, negate, name) => waitFor(async () => run(check, await getValue(), negate, name), options).then(() => {}), false);
}

export const expect = Object.assign(expectImpl, { any, objectContaining, arrayContaining, poll });

// Kept for the rare direct use (e.g. a custom message).
export { assert };
