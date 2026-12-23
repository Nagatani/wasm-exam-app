import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import { z } from '../src/lib/schema.ts';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assertType = <T extends true>(value: T) => value;

function issue(result: { success: boolean; error?: { issues: { message: string; path: (string | number)[] }[] } }) {
  expect(result.success).toBe(false);
  return result.error!.issues[0];
}

describe('schema (zod-compatible subset)', () => {
  const body = z.object({
    title: z.string().trim().min(1, 'タイトルは必須です。'),
    description: z.string().nullable().optional(),
    points: z.number().int().min(0).default(0),
    tags: z.array(z.string().max(3)).max(2).optional(),
  });

  it('infers optional keys and defaults like zod', () => {
    type Out = z.infer<typeof body>;
    assertType<Equal<Out, { title: string; points: number; description?: string | null | undefined; tags?: string[] | undefined }>>(true);
  });

  it('keeps only known keys, leaves out undefined ones and applies defaults', () => {
    const r = body.safeParse({ title: '  A  ', isAdmin: true, role: 'TEACHER' });
    expect(r).toEqual({ success: true, data: { title: 'A', points: 0 } });
    expect(Object.keys(r.data!)).toEqual(['title', 'points']);
    expect(body.safeParse({ title: 'A', description: null }).data).toEqual({ title: 'A', description: null, points: 0 });
  });

  it('runs checks in chain order and reports the first failure with its path', () => {
    expect(issue(body.safeParse({ title: '   ' }))).toEqual({ message: 'タイトルは必須です。', path: ['title'] });
    expect(issue(body.safeParse({ title: 'A', tags: ['ok', 'long'] }))).toEqual({
      message: 'tags.1は3文字以下で入力してください。',
      path: ['tags', 1],
    });
    expect(issue(body.safeParse({ title: 'A', points: 1.5 })).message).toBe('pointsは整数で入力してください。');
    expect(issue(body.safeParse({})).message).toBe('titleは必須です。');
    expect(issue(body.safeParse(null)).message).toBe('入力の形式が正しくありません。');
    expect(issue(body.safeParse([])).message).toBe('入力の形式が正しくありません。');
  });

  it('rejects non-finite numbers and wrong types', () => {
    const n = z.number();
    expect(n.safeParse(Number.NaN).success).toBe(false);
    expect(n.safeParse(Infinity).success).toBe(false);
    expect(n.safeParse('1').success).toBe(false);
    expect(z.number().positive().safeParse(0).success).toBe(false);
    expect(z.number().nonnegative().safeParse(0).success).toBe(true);
    expect(z.boolean().safeParse('true').success).toBe(false);
  });

  it('enum, literal and regex', () => {
    const mode = z.enum(['EXAM', 'PRACTICE']);
    assertType<Equal<z.infer<typeof mode>, 'EXAM' | 'PRACTICE'>>(true);
    expect(mode.safeParse('EXAM').success).toBe(true);
    expect(mode.safeParse('exam').success).toBe(false);
    expect(z.literal('v1').safeParse('v2').success).toBe(false);
    expect(z.string().regex(/^\d+$/, '数字のみ').safeParse('1a').error!.issues[0].message).toBe('数字のみ');
  });

  it('coerce.date accepts ISO strings and rejects garbage', () => {
    const d = z.coerce.date().nullable().optional();
    expect(d.safeParse('2026-01-02T03:04:05Z').data).toEqual(new Date('2026-01-02T03:04:05Z'));
    expect(d.safeParse(null).data).toBe(null);
    expect(d.safeParse(undefined).data).toBe(undefined);
    expect(d.safeParse('not a date').success).toBe(false);
  });

  it('partial, transform, refine and superRefine', () => {
    expect(body.partial().safeParse({}).data).toEqual({});
    expect(body.partial().safeParse({ title: '' }).success).toBe(false);
    expect(z.string().transform((s) => s.length).safeParse('abc').data).toBe(3);

    const unique = z.array(z.string()).refine((a) => new Set(a).size === a.length, { message: '重複', path: ['x'] });
    expect(issue(z.object({ a: unique }).safeParse({ a: ['p', 'p'] }))).toEqual({ message: '重複', path: ['a', 'x'] });

    const exam = z.object({ mode: z.string(), limit: z.number().nullable().default(null) }).superRefine((v, ctx) => {
      if (v.mode === 'EXAM' && v.limit == null) ctx.addIssue({ message: '制限時間', path: ['limit'] });
    });
    expect(issue(exam.safeParse({ mode: 'EXAM' }))).toEqual({ message: '制限時間', path: ['limit'] });
    expect(exam.safeParse({ mode: 'PRACTICE' }).data).toEqual({ mode: 'PRACTICE', limit: null });
  });

  it('array bounds', () => {
    const a = z.array(z.number()).min(1).max(2);
    expect(issue(a.safeParse([])).message).toBe('入力は1件以上必要です。');
    expect(a.safeParse([1, 2, 3]).success).toBe(false);
    expect(issue(a.safeParse([1, 'x'])).path).toEqual([1]);
  });
});
