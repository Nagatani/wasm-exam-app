import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loginPathFor, safeReturnPath } from './returnPath.ts';

test('returns to a same-site path', () => {
  assert.equal(safeReturnPath('/student/exams/e1/tasks/t1'), '/student/exams/e1/tasks/t1');
  assert.equal(safeReturnPath('/teacher/exams/e1?tab=2'), '/teacher/exams/e1?tab=2');
});

test('anything else goes home', () => {
  for (const bad of [null, undefined, '', 'student', '//evil.example', '/\\evil.example', 'https://evil.example', '/login', '/login?next=/x', '/signup']) {
    assert.equal(safeReturnPath(bad), '/', String(bad));
  }
});

test('loginPathFor round-trips through safeReturnPath', () => {
  assert.equal(loginPathFor('/'), '/login');
  const url = loginPathFor('/student/exams/e1/finished?x=1');
  const next = new URLSearchParams(url.split('?')[1]).get('next');
  assert.equal(safeReturnPath(next), '/student/exams/e1/finished?x=1');
});
