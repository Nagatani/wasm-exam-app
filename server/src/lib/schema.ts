// Request-body validation: the small subset of zod's API this server uses,
// with the same meaning, so the route schemas read like zod (`z.object({ … })`,
// `.safeParse(body)` → `{ success, data }` or `{ success: false, error: { issues } }`).
//
// - An object keeps only the keys of its shape (unknown keys are dropped, so a
//   parsed body can be written to the database as is); a key whose value
//   parses to `undefined` is left out.
// - Checks run in the order they were chained, and parsing stops at the first
//   failure (routes answer with `issues[0].message` only).
// - `.default(v)` replaces an `undefined` input without validating `v`.
// - A failed check without its own message gets a Japanese default that names
//   the field.

export type Path = (string | number)[];
export interface Issue {
  message: string;
  path: Path;
}
export type SafeParseResult<T> =
  | { success: true; data: T; error?: undefined }
  | { success: false; data?: undefined; error: { issues: Issue[] } };

class ParseFailure extends Error {
  readonly issue: Issue;
  constructor(message: string, path: Path) {
    super(message);
    this.issue = { message, path };
  }
}

function label(path: Path): string {
  return path.length === 0 ? '入力' : path.join('.');
}

function fail(path: Path, message: string | undefined, fallback: (label: string) => string): never {
  throw new ParseFailure(message ?? fallback(label(path)), path);
}

function typeError(path: Path, value: unknown): never {
  fail(path, undefined, (l) => (value === undefined ? `${l}は必須です。` : `${l}の形式が正しくありません。`));
}

type Step<T> = (value: T, path: Path) => T;

export abstract class Schema<Out> {
  declare readonly _output: Out;

  abstract _parse(input: unknown, path: Path): Out;

  safeParse(input: unknown): SafeParseResult<Out> {
    try {
      return { success: true, data: this._parse(input, []) };
    } catch (err) {
      if (err instanceof ParseFailure) return { success: false, error: { issues: [err.issue] } };
      throw err;
    }
  }

  optional(): Schema<Out | undefined> {
    return new Wrapped(this, (input, path) => (input === undefined ? undefined : this._parse(input, path)));
  }

  nullable(): Schema<Out | null> {
    return new Wrapped(this, (input, path) => (input === null ? null : this._parse(input, path)));
  }

  default(value: Exclude<Out, undefined>): Schema<Exclude<Out, undefined>> {
    return new Wrapped(this, (input, path) =>
      input === undefined ? value : (this._parse(input, path) as Exclude<Out, undefined>),
    );
  }

  transform<U>(fn: (value: Out) => U): Schema<U> {
    return new Wrapped(this, (input, path) => fn(this._parse(input, path)));
  }

  refine(check: (value: Out) => boolean, options: { message: string; path?: Path }): Schema<Out> {
    return new Wrapped(this, (input, path) => {
      const value = this._parse(input, path);
      if (!check(value)) throw new ParseFailure(options.message, [...path, ...(options.path ?? [])]);
      return value;
    });
  }

  /** `ctx.addIssue()` fails the parse with that issue (the first one wins). */
  superRefine(fn: (value: Out, ctx: { addIssue(issue: { message: string; path?: Path }): void }) => void): Schema<Out> {
    return new Wrapped(this, (input, path) => {
      const value = this._parse(input, path);
      fn(value, {
        addIssue: (issue) => {
          throw new ParseFailure(issue.message, [...path, ...(issue.path ?? [])]);
        },
      });
      return value;
    });
  }
}

class Wrapped<In, Out> extends Schema<Out> {
  readonly inner: Schema<In>;
  private readonly fn: (input: unknown, path: Path) => Out;
  constructor(inner: Schema<In>, fn: (input: unknown, path: Path) => Out) {
    super();
    this.inner = inner;
    this.fn = fn;
  }
  _parse(input: unknown, path: Path): Out {
    return this.fn(input, path);
  }
}

// A schema with chainable checks; each check returns a new schema.
abstract class Checked<T> extends Schema<T> {
  protected steps: Step<T>[] = [];
  protected abstract base(input: unknown, path: Path): T;
  protected with(step: Step<T>): this {
    const copy = Object.create(Object.getPrototypeOf(this)) as this;
    Object.assign(copy, this);
    copy.steps = [...this.steps, step];
    return copy;
  }
  _parse(input: unknown, path: Path): T {
    let value = this.base(input, path);
    for (const step of this.steps) value = step(value, path);
    return value;
  }
}

class StringSchema extends Checked<string> {
  protected base(input: unknown, path: Path): string {
    if (typeof input !== 'string') typeError(path, input);
    return input;
  }
  trim(): this {
    return this.with((v) => v.trim());
  }
  min(n: number, message?: string): this {
    return this.with((v, path) => {
      if (v.length < n) fail(path, message, (l) => (n === 1 ? `${l}は必須です。` : `${l}は${n}文字以上で入力してください。`));
      return v;
    });
  }
  max(n: number, message?: string): this {
    return this.with((v, path) => {
      if (v.length > n) fail(path, message, (l) => `${l}は${n}文字以下で入力してください。`);
      return v;
    });
  }
  regex(re: RegExp, message?: string): this {
    return this.with((v, path) => {
      if (!re.test(v)) fail(path, message, (l) => `${l}の形式が正しくありません。`);
      return v;
    });
  }
}

class NumberSchema extends Checked<number> {
  protected base(input: unknown, path: Path): number {
    if (typeof input !== 'number' || !Number.isFinite(input)) typeError(path, input);
    return input;
  }
  int(message?: string): this {
    return this.with((v, path) => {
      if (!Number.isInteger(v)) fail(path, message, (l) => `${l}は整数で入力してください。`);
      return v;
    });
  }
  min(n: number, message?: string): this {
    return this.with((v, path) => {
      if (v < n) fail(path, message, (l) => `${l}は${n}以上で入力してください。`);
      return v;
    });
  }
  max(n: number, message?: string): this {
    return this.with((v, path) => {
      if (v > n) fail(path, message, (l) => `${l}は${n}以下で入力してください。`);
      return v;
    });
  }
  positive(message?: string): this {
    return this.with((v, path) => {
      if (!(v > 0)) fail(path, message, (l) => `${l}は0より大きい値で入力してください。`);
      return v;
    });
  }
  nonnegative(message?: string): this {
    return this.min(0, message);
  }
}

class BooleanSchema extends Schema<boolean> {
  _parse(input: unknown, path: Path): boolean {
    if (typeof input !== 'boolean') typeError(path, input);
    return input;
  }
}

class LiteralSchema<T extends string | number | boolean> extends Schema<T> {
  readonly value: T;
  constructor(value: T) {
    super();
    this.value = value;
  }
  _parse(input: unknown, path: Path): T {
    if (input !== this.value) typeError(path, input);
    return this.value;
  }
}

class EnumSchema<T extends string> extends Schema<T> {
  readonly options: readonly T[];
  constructor(options: readonly T[]) {
    super();
    this.options = options;
  }
  _parse(input: unknown, path: Path): T {
    if (!this.options.includes(input as T)) {
      fail(path, undefined, (l) => (input === undefined ? `${l}は必須です。` : `${l}の値が正しくありません。`));
    }
    return input as T;
  }
}

class DateSchema extends Schema<Date> {
  // z.coerce.date(): a date string (ISO). Not whatever else `new Date()` takes:
  // null would be 1970, and an object can throw.
  _parse(input: unknown, path: Path): Date {
    const date = new Date(typeof input === 'string' ? input : Number.NaN);
    if (Number.isNaN(date.getTime())) fail(path, undefined, (l) => `${l}は日時として正しくありません。`);
    return date;
  }
}

class ArraySchema<T> extends Checked<T[]> {
  readonly element: Schema<T>;
  constructor(element: Schema<T>) {
    super();
    this.element = element;
  }
  protected base(input: unknown, path: Path): T[] {
    if (!Array.isArray(input)) typeError(path, input);
    return input.map((item, i) => this.element._parse(item, [...path, i]));
  }
  min(n: number, message?: string): this {
    return this.with((v, path) => {
      if (v.length < n) fail(path, message, (l) => `${l}は${n}件以上必要です。`);
      return v;
    });
  }
  max(n: number, message?: string): this {
    return this.with((v, path) => {
      if (v.length > n) fail(path, message, (l) => `${l}は${n}件以下にしてください。`);
      return v;
    });
  }
}

type Shape = Record<string, Schema<unknown>>;
type OptionalKeys<S extends Shape> = { [K in keyof S]: undefined extends S[K]['_output'] ? K : never }[keyof S];
type Flatten<T> = { [K in keyof T]: T[K] };
export type ObjectOutput<S extends Shape> = Flatten<
  { [K in Exclude<keyof S, OptionalKeys<S>>]: S[K]['_output'] } & { [K in OptionalKeys<S>]?: S[K]['_output'] }
>;

class ObjectSchema<S extends Shape> extends Schema<ObjectOutput<S>> {
  readonly shape: S;
  constructor(shape: S) {
    super();
    this.shape = shape;
  }
  _parse(input: unknown, path: Path): ObjectOutput<S> {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) typeError(path, input);
    const source = input as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, schema] of Object.entries(this.shape)) {
      const own = Object.hasOwn(source, key) ? source[key] : undefined;
      const value = schema._parse(own, [...path, key]);
      if (value !== undefined) out[key] = value;
    }
    return out as ObjectOutput<S>;
  }
  /** Every field optional (for PATCH bodies). */
  partial(): ObjectSchema<{ [K in keyof S]: Schema<S[K]['_output'] | undefined> }> {
    const shape = Object.fromEntries(Object.entries(this.shape).map(([k, s]) => [k, s.optional()]));
    return new ObjectSchema(shape) as ObjectSchema<{ [K in keyof S]: Schema<S[K]['_output'] | undefined> }>;
  }
}

export const z = {
  string: () => new StringSchema(),
  number: () => new NumberSchema(),
  boolean: () => new BooleanSchema(),
  literal: <const T extends string | number | boolean>(value: T) => new LiteralSchema(value),
  enum: <const T extends string>(options: readonly T[]) => new EnumSchema(options),
  array: <T>(element: Schema<T>) => new ArraySchema(element),
  object: <S extends Shape>(shape: S) => new ObjectSchema(shape),
  coerce: { date: () => new DateSchema() },
};

export declare namespace z {
  type infer<T extends Schema<unknown>> = T['_output'];
}
