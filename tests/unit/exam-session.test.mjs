import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readAnswers, readSession, readViolations } from '../../src/lib/exam-session.ts';

test('only two plain strings open an exam attempt', () => {
  assert.deepEqual(readSession({ attemptId: 'a', sessionToken: 't', extra: 1 }), { id: 'a', sessionToken: 't' });
  for (const bad of [null, undefined, 'x', {}, { attemptId: 'a' }, { attemptId: '', sessionToken: 't' }, { attemptId: { $ne: null }, sessionToken: { $ne: null } }, { attemptId: 'a', sessionToken: { $gt: '' } }, { attemptId: ['a'], sessionToken: 't' }]) assert.equal(readSession(bad), null);
});

test('answers keep text only', () => {
  assert.deepEqual(readAnswers({ q1: 'a', q2: { toString: 1 }, q3: 4, q4: '' }), { q1: 'a', q4: '' });
  for (const bad of [null, 'a', ['a'], undefined]) assert.equal(readAnswers(bad), null);
});

test('violation counts are plain numbers', () => {
  assert.deepEqual(readViolations({ tabSwitches: 2, fullScreenExits: -1, more: {} }), { tabSwitches: 2, fullScreenExits: 0 });
  assert.deepEqual(readViolations({ tabSwitches: { $gt: 1 }, fullScreenExits: Infinity }), { tabSwitches: 0, fullScreenExits: 0 });
  assert.equal(readViolations(undefined), null);
});
