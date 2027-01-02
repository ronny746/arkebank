// Run with `npm test` (Node's built-in runner strips TypeScript types natively).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocateDifficultyTargets, fillTargets, fitSplitToAvailability, hasShortfall, moveSplit, planMix } from '../../src/lib/difficulty-split.ts';

test('allocation always sums to the requested count', () => {
  for (const count of [1, 7, 25, 75, 180]) {
    for (const split of [[30, 50, 20], [0, 0, 100], [33, 33, 34], [100, 0, 0]]) {
      const targets = allocateDifficultyTargets(count, split);
      assert.equal(targets.reduce((a, b) => a + b, 0), count, `${count} ${split}`);
    }
  }
});

test('0% levels get zero questions (100% tough stays tough)', () => {
  assert.deepEqual(allocateDifficultyTargets(25, [0, 0, 100]), [0, 0, 25]);
});

test('fitted split never asks a level for more than it has', () => {
  // Reproduces TestlyPro "Oscillations": no Moderate questions at all.
  const fitted = fitSplitToAvailability(25, [30, 50, 20], [25, 0, 25]);
  assert.ok(fitted);
  assert.equal(fitted.reduce((a, b) => a + b, 0), 100);
  const targets = allocateDifficultyTargets(25, fitted);
  assert.equal(targets[1], 0);
  assert.ok(targets[0] <= 25 && targets[2] <= 25);
});

test('fitted split keeps the original when it already fits', () => {
  assert.deepEqual(fitSplitToAvailability(25, [30, 50, 20], [25, 25, 25]), [30, 50, 20]);
});

test('fitted split respects tight per-level caps exactly', () => {
  const fitted = fitSplitToAvailability(20, [30, 50, 20], [10, 3, 7]);
  assert.ok(fitted);
  const [easy, medium, hard] = allocateDifficultyTargets(20, fitted);
  assert.ok(easy <= 10 && medium <= 3 && hard <= 7);
  assert.equal(easy + medium + hard, 20);
});

test('returns null when the scope cannot fill the paper at all', () => {
  assert.equal(fitSplitToAvailability(25, [30, 50, 20], [5, 5, 5]), null);
});

test('hasShortfall flags only levels that are short', () => {
  const ok = { requested: 10, levels: { easy: { needed: 3, available: 10 }, medium: { needed: 5, available: 5 }, hard: { needed: 2, available: 10 } } };
  const short = { ...ok, levels: { ...ok.levels, medium: { needed: 5, available: 4 } } };
  assert.equal(hasShortfall(ok), false);
  assert.equal(hasShortfall(short), true);
});

test('moving one slider keeps 100 and only the nearest level gives way', () => {
  const start = { easy: 30, medium: 50, hard: 20 };
  assert.deepEqual(moveSplit(start, 'easy', 40), { easy: 40, medium: 40, hard: 20 });
  assert.deepEqual(moveSplit(start, 'hard', 40), { easy: 30, medium: 30, hard: 40 });
  assert.deepEqual(moveSplit(start, 'medium', 60), { easy: 20, medium: 60, hard: 20 });
  assert.deepEqual(moveSplit(start, 'hard', 100), { easy: 0, medium: 0, hard: 100 });
  assert.deepEqual(moveSplit(start, 'easy', Number('')), { easy: 0, medium: 80, hard: 20 });
  for (const level of ['easy', 'medium', 'hard']) {
    for (let value = -5; value <= 105; value += 1) {
      const next = moveSplit(start, level, value);
      assert.equal(next.easy + next.medium + next.hard, 100);
      assert.ok(Math.min(next.easy, next.medium, next.hard) >= 0);
    }
  }
});

test('auto-fill covers a short level from the nearest one', () => {
  assert.deepEqual(fillTargets({ easy: 8, medium: 12, hard: 5 }, { easy: 25, medium: 0, hard: 25 }), { easy: 20, medium: 0, hard: 5 });
  assert.deepEqual(fillTargets({ easy: 8, medium: 12, hard: 5 }, { easy: 9, medium: 13, hard: 0 }), { easy: 9, medium: 13, hard: 3 });
  assert.deepEqual(fillTargets({ easy: 8, medium: 12, hard: 5 }, { easy: 25, medium: 25, hard: 25 }), { easy: 8, medium: 12, hard: 5 });
});

test('auto-fill always keeps the requested total', () => {
  for (let easy = 0; easy <= 12; easy += 1) for (let medium = 0; medium <= 12; medium += 1) for (let hard = 0; hard <= 12; hard += 1) {
    const filled = fillTargets({ easy: 3, medium: 5, hard: 2 }, { easy, medium, hard });
    assert.equal(filled.easy + filled.medium + filled.hard, 10);
    if (easy + medium + hard >= 10) assert.ok(filled.easy <= easy && filled.medium <= medium && filled.hard <= hard);
  }
});

test('ARKE Original auto select gives exactly the chosen number in the asked split', () => {
  const stock = ['mcq', 'tf', 'sa'].flatMap((type) => ['1', '2', '3'].map((level) => ({ type, marks: 1, level, parts: 1, available: 100 })));
  const added = (counts, from = stock) => counts.reduce((sum, count, index) => sum + count * from[index].parts, 0);
  const perLevel = (counts, from = stock) => ['1', '2', '3'].map((level) => added(counts.map((count, index) => (from[index].level === level ? count : 0)), from));
  for (const total of [1, 7, 25, 40, 113, 180]) {
    for (const split of [[30, 50, 20], [0, 0, 100], [33, 33, 34], [100, 0, 0]]) {
      const counts = planMix(stock, total, split);
      assert.equal(added(counts), total);
      assert.deepEqual(perLevel(counts), allocateDifficultyTargets(total, split));
    }
  }
  // Every type gets a fair turn.
  const even = planMix(stock, 30, [30, 50, 20]);
  for (const type of ['mcq', 'tf', 'sa']) assert.equal(even.reduce((sum, count, index) => sum + (stock[index].type === type ? count : 0), 0), 10);

  // A scarce level is covered by the nearest one.
  const scarce = stock.map((item) => (item.level === '3' ? { ...item, available: 1 } : item));
  assert.deepEqual(perLevel(planMix(scarce, 30, [30, 40, 30]), scarce), [9, 18, 3]);

  // Cases add all their parts, and never push the paper past its size.
  const cases = [{ type: 'case', marks: 4, level: '1', parts: 3, available: 9 }, { type: 'mcq', marks: 1, level: '1', parts: 1, available: 2 }, { type: 'mcq', marks: 1, level: '3', parts: 1, available: 9 }];
  for (let total = 1; total <= 38; total += 1) {
    for (const split of [[30, 50, 20], [100, 0, 0], [0, 0, 100]]) assert.equal(added(planMix(cases, total, split), cases), total);
  }
  assert.equal(added(planMix([cases[0]], 10, [30, 50, 20]), cases), 9);

  // The teacher's own numbers stay; only the rest is filled.
  const kept = planMix(stock, 20, [30, 50, 20], [0, 0, 7]);
  assert.ok(kept[2] >= 7);
  assert.equal(added(kept), 20);
  assert.equal(added(planMix(stock, 5, [30, 50, 20], [9])), 9);
});
