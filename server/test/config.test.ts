import { afterEach, describe, it } from 'node:test';
import { expect } from './expect.ts';
import { config, validateConfig } from '../src/config.ts';

const touched = ['JUDGE_CONCURRENCY', 'GRADING_CONCURRENCY', 'JUDGE_URL', 'JUDGE_URLS', 'PORT'];
const saved = Object.fromEntries(touched.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of touched) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('config', () => {
  it('uses the documented defaults', () => {
    for (const k of touched) delete process.env[k];
    expect(config.judgeConcurrency()).toBe(2);
    expect(config.gradingConcurrency()).toBe(4); // 2 × judge slots
    expect(config.gradingSweepIntervalSeconds()).toBe(60);
    expect(config.judgeUrl()).toBe('');
    expect(validateConfig()).toEqual([]);
  });

  it('derives grading concurrency from the judge slots unless set', () => {
    process.env.JUDGE_CONCURRENCY = '6';
    delete process.env.GRADING_CONCURRENCY;
    expect(config.gradingConcurrency()).toBe(12);
    process.env.GRADING_CONCURRENCY = '3';
    expect(config.gradingConcurrency()).toBe(3);
  });

  it('reports an invalid value and falls back to the default meanwhile', () => {
    process.env.JUDGE_CONCURRENCY = 'four';
    process.env.PORT = '0';
    expect(config.judgeConcurrency()).toBe(2);
    const problems = validateConfig();
    expect(problems.some((p) => p.startsWith('JUDGE_CONCURRENCY=four'))).toBe(true);
    expect(problems.some((p) => p.startsWith('PORT=0'))).toBe(true);
  });

  it('normalizes JUDGE_URL and rejects the removed JUDGE_URLS', () => {
    process.env.JUDGE_URL = 'http://judge:8080/';
    expect(config.judgeUrl()).toBe('http://judge:8080');
    process.env.JUDGE_URLS = 'http://a:8080,http://b:8080';
    expect(validateConfig().some((p) => p.includes('JUDGE_URLS'))).toBe(true);
    process.env.JUDGE_URL = 'judge:8080';
    delete process.env.JUDGE_URLS;
    expect(validateConfig().some((p) => p.startsWith('JUDGE_URL='))).toBe(true);
  });
});
