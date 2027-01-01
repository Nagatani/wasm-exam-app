import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import { parsePortableExams } from '../src/lib/taskPortable.ts';

// docs/exam-json.md and docs/exam-json.schema.json are what a converter from
// another system is written against: they have to say what the import does.
// docs/data-import.md has two such converters, run here as printed.

const docs = path.resolve(import.meta.dirname, '../../docs');
const markdown = fs.readFileSync(path.join(docs, 'exam-json.md'), 'utf8');
const examples = [...markdown.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]!));

interface Node {
  properties?: Record<string, Node>;
  required?: string[];
  items?: Node;
  enum?: string[];
  default?: unknown;
  type?: string | string[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  minLength?: number;
  maxLength?: number;
  maxItems?: number;
}
const schema: Node = JSON.parse(fs.readFileSync(path.join(docs, 'exam-json.schema.json'), 'utf8'));

// Every key present, and optional ones at their defaults where they have one.
const FULL = {
  format: 'wasm-exam/v2',
  exams: [{
    exam: {
      title: 'T', description: null, mode: 'EXAM', status: 'DRAFT', course: { name: 'C', term: null }, timeLimitMinutes: 30, maxAttempts: 1,
      defaultLanguage: 'C', opensAt: null, closesAt: null, dueAt: null, startCode: null, editorCompletion: true, practiceDuringExam: false,
      shuffleTasks: false, isTrial: false, scoresHeld: false, resultsReleased: false, solutionsReleased: false,
    },
    objectives: [{ unit: '', description: 'D' }],
    tasks: [{
      title: 'T', statementMarkdown: '', language: 'C', starterCode: null, points: 1, comparisonMode: 'EXACT', floatTolerance: 0.1,
      allowPartialCredit: false, tags: [], isPublic: false, aiHintEnabled: false, aiHintMaxStage: 2, explanationMarkdown: '',
      solutionAfterSolved: false, objectiveIndex: null,
      testCases: [{ input: '', expectedOutput: '', isSample: true, order: 0, timeLimitMs: 2000, memoryLimitMb: 128,
        files: [{ name: 'in.txt', content: '' }], expectedFiles: [{ name: 'out.txt', content: '' }] }],
      solutions: [{ language: 'C', code: 'x' }], wrongAnswers: [{ note: '', code: 'x' }],
    }],
  }],
  images: [{ name: 'a.png', data: '' }],
};

type Json = Record<string, unknown>;
/** Each object of the schema with its counterpart in FULL (path from the root). */
function* objects(node: Node, at: (string | number)[] = []): Generator<{ node: Node; at: (string | number)[] }> {
  if (node.properties) {
    yield { node, at };
    for (const [key, child] of Object.entries(node.properties)) yield* objects(child, [...at, key]);
  }
  if (node.items) yield* objects(node.items, [...at, 0]);
}
const get = (root: unknown, at: (string | number)[]) => at.reduce<unknown>((v, key) => (v as Json)[key], root) as Json;
function tryWith(at: (string | number)[], change: (object: Json) => void) {
  const copy = structuredClone(FULL);
  change(get(copy, at));
  return parsePortableExams(copy);
}

describe('docs/exam-json', () => {
  it('every example in the document can be imported', () => {
    expect(examples.length).toBe(2);
    for (const example of examples) expect(parsePortableExams(example).error?.issues).toBe(undefined);
  });

  it("the manual's converters write files that can be imported", () => {
    const manual = fs.readFileSync(path.join(docs, 'data-import.md'), 'utf8');
    const scripts = [...manual.matchAll(/```python\n([\s\S]*?)```/g)].map((m) => m[1]!);
    expect(scripts.length).toBe(2);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'data-import-'));
    const write = (name: string, content: string | Buffer) => {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), content);
    };
    const convert = (script: string, ...args: string[]) => {
      write('convert.py', script);
      execFileSync('python3', ['convert.py', ...args, 'out.json'], { cwd: dir, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
      const parsed = parsePortableExams(JSON.parse(fs.readFileSync(path.join(dir, 'out.json'), 'utf8')));
      expect(parsed.error?.issues).toBe(undefined);
      return parsed.data!;
    };
    try {
      // As a spreadsheet saves it: a BOM, CRLF, quoted cells with line breaks.
      write('problems.csv', '\ufeff試験名,問題名,問題文,言語,配点,解答例\r\n第1回,和,"1行目\n""2行目""",python,10,"a = input()\nprint(a)"\r\n第2回,和,本文,C,5,\r\n');
      write('tests.csv', '\ufeff試験名,問題名,入力,出力,サンプル\r\n第1回,和,"1\n2",3,1\r\n第1回,和,,0,\r\n第2回,和,1,1,1\r\n');
      const csv = convert(scripts[0]!, 'problems.csv', 'tests.csv');
      expect(csv.exams.map((e) => [e.exam.title, e.tasks.length])).toEqual([['第1回', 1], ['第2回', 1]]);
      expect(csv.exams[0]!.tasks[0]).toMatchObject({
        statementMarkdown: '1行目\n"2行目"', language: 'PYTHON', points: 10, solutions: [{ language: 'PYTHON', code: 'a = input()\nprint(a)' }],
      });
      expect(csv.exams[0]!.tasks[0]!.testCases.map((t) => [t.input, t.expectedOutput, t.isSample])).toEqual([['1\n2\n', '3\n', true], ['', '0\n', false]]);
      expect(csv.exams[1]!.tasks[0]!.solutions).toEqual([]);

      const task = 'problems/第1回 演習/01 2倍';
      write(`${task}/statement.md`, '本文\n![図](fig.png)\n');
      write(`${task}/fig.png`, Buffer.from('png'));
      write(`${task}/solution.java`, 'void main() {}');
      write(`${task}/sample/1.in`, '3\n');
      write(`${task}/sample/1.out`, '6\n');
      write(`${task}/secret/1.in`, '-5\n');
      write(`${task}/secret/1.out`, '-10\n');
      const folder = convert(scripts[1]!, 'problems');
      expect(folder.exams[0]!.exam.title).toBe('第1回 演習');
      expect(folder.exams[0]!.tasks[0]).toMatchObject({
        title: '01 2倍', statementMarkdown: '本文\n![図](/uploads/1.png)\n', language: 'JAVA', solutions: [{ language: 'JAVA', code: 'void main() {}' }],
      });
      expect(folder.exams[0]!.tasks[0]!.testCases.map((t) => [t.input, t.isSample])).toEqual([['3\n', true], ['-5\n', false]]);
      expect(folder.images).toEqual([{ name: '1.png', data: Buffer.from('png').toString('base64') }]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the JSON Schema has the keys, the required ones and the defaults of the import', () => {
    const parsed = parsePortableExams(FULL);
    expect(parsed.error?.issues).toBe(undefined);
    for (const { node, at } of objects(schema)) {
      expect(Object.keys(get(parsed.data, at)).sort()).toEqual(Object.keys(node.properties!).sort());
      for (const [key, property] of Object.entries(node.properties!)) {
        const without = tryWith(at, (o) => delete o[key]);
        // The schema says it with if / then: only an EXAM needs a time limit.
        const required = node.required?.includes(key) || key === 'timeLimitMinutes';
        expect([...at, key, without.success]).toEqual([...at, key, !required]);
        if (without.success && 'default' in property) expect(get(without.data, at)[key]).toEqual(property.default);
      }
    }
  });

  it('the JSON Schema has the limits and choices of the import', () => {
    for (const { node, at } of objects(schema)) {
      for (const [key, p] of Object.entries(node.properties!)) {
        const accepts = (value: unknown) => tryWith(at, (o) => (o[key] = value)).success;
        const check = (value: unknown, expected: boolean) =>
          expect([...at, key, String(value).slice(0, 20), accepts(value)]).toEqual([...at, key, String(value).slice(0, 20), expected]);
        for (const value of p.enum ?? []) check(value, true);
        if (p.enum) check('OTHER', false);
        // The one objective in FULL allows only 0.
        if (p.minimum !== undefined) {
          check(p.minimum, true);
          check(p.minimum - 1, false);
        }
        if (p.exclusiveMinimum !== undefined) check(p.exclusiveMinimum, false);
        if (p.maximum !== undefined) {
          check(p.maximum, true);
          check(p.maximum + 1, false);
        }
        if (p.minLength !== undefined) check('', false);
        if (p.maxLength !== undefined) {
          check('x'.repeat(p.maxLength), true);
          check('x'.repeat(p.maxLength + 1), false);
        }
        if (p.maxItems !== undefined) {
          const item = (get(FULL, at)[key] as object[])[0]!;
          // Files need names of their own.
          const items = (n: number) => Array.from({ length: n }, (_, i) => ('name' in item ? { ...item, name: `${i}` } : item));
          check(items(p.maxItems), true);
          check(items(p.maxItems + 1), false);
        }
        // null: a PRACTICE has none (the schema's if / then).
        if (p.type && key !== 'timeLimitMinutes') check(null, p.type.includes('null'));
        if ([p.type].flat().some((t) => t === 'integer' || t === 'boolean')) check('1', false);
      }
    }
  });
});
