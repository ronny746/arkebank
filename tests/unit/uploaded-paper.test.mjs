import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerLines, freeMixUnits, groupMixUnits, isCorrectOption, matchStem, moveQuestionBlock, questionBlock, readMixCells, sameLetters, shortAnswer, toggleLetter, uploadFieldsOf } from '../../src/lib/uploaded-paper.ts';

const row = (_id, question_type, marks, difficulty, extra = {}) => ({ _id, question_type, marks, difficulty, ...extra });
const caseRows = [
  row('c2', 'case', 1, '2', { case_id: 'M6-01-C01', case_part: 2 }),
  row('c1', 'case', 1, '1', { case_id: 'M6-01-C01', case_part: 1 }),
  row('c3', 'case', 2, '3', { case_id: 'M6-01-C01', case_part: 3 }),
];

test('a case is one unit: parts in order, marks added, level of the first part', () => {
  assert.deepEqual(groupMixUnits([row('a', 'vsa', 2, '1'), ...caseRows]), [
    { type: 'vsa', marks: 2, level: '1', ids: ['a'] },
    { type: 'case', marks: 4, level: '1', ids: ['c1', 'c2', 'c3'] },
  ]);
  assert.equal(freeMixUnits(groupMixUnits(caseRows), ['c2']).length, 0);
});

test('cells from the browser are checked', () => {
  const cell = { type: 'vsa', marks: 2, level: '1', count: 3 };
  const read = (value) => readMixCells(value, ['vsa', 'la']);
  assert.deepEqual(read([cell]), [cell]);
  // Cases of 2 and of 3 questions are two different cells.
  assert.equal(read([{ ...cell, parts: 2 }, { ...cell, parts: 3 }]).length, 2);
  assert.equal(read([{ ...cell, parts: 0 }]), null);
  for (const bad of [null, [], [null], [{ ...cell, type: 'x' }], [{ ...cell, count: 0 }], [{ ...cell, count: 1.5 }], [{ ...cell, count: 999 }], [{ ...cell, marks: { $gt: 0 } }], [{ ...cell, level: '4' }], [cell, cell]]) assert.equal(read(bad), null);
});

test('moving never lands inside a case', () => {
  const part = (id) => ({ id, lang: 'en', case_id: 'X' });
  const paper = [{ id: 1 }, part(2), part(3), { id: 4 }];
  const ids = (list) => list.map((item) => item.id);
  assert.deepEqual(questionBlock(paper, 2), [1, 2]);
  assert.deepEqual(ids(moveQuestionBlock(paper, 0, 'down')), [2, 3, 1, 4]);
  assert.deepEqual(ids(moveQuestionBlock(paper, 3, 'up')), [1, 4, 2, 3]);
  assert.deepEqual(ids(moveQuestionBlock(paper, 2, 'up')), [2, 3, 1, 4]);
  assert.deepEqual(ids(moveQuestionBlock(paper, 1, 'down')), [1, 4, 2, 3]);
  assert.equal(moveQuestionBlock(paper, 0, 'up'), paper);
  // The same case in the other language is a separate block.
  assert.deepEqual(questionBlock([part(1), { ...part(2), lang: 'hi' }], 0), [0, 0]);
});

test('several right letters', () => {
  assert.ok(sameLetters('c, a', 'A, C'));
  assert.ok(!sameLetters('a', 'A, C'));
  assert.ok(!sameLetters('a,c,'.repeat(1000), 'A, C'));
  assert.equal(toggleLetter('c', 'A'), 'a, c');
  assert.equal(toggleLetter('a, c', 'c'), 'a');
  const question = { dataset: 'arke_original', correct_option: 'A, C', correct_answer: 'b' };
  assert.deepEqual(['a', 'b', 'c'].map((key) => isCorrectOption(question, key)), [true, false, true]);
  assert.ok(isCorrectOption({ correct_answer: 'B' }, 'b'));
});

test('quick key shows short plain answers only', () => {
  const upper = (key) => key.toUpperCase();
  assert.equal(shortAnswer({ correct_option: 'A,C' }, upper), 'A, C');
  assert.equal(shortAnswer({ correct_answer: '25', unit: 'm' }, upper), '25 m');
  assert.equal(shortAnswer({ correct_answer: 'x'.repeat(60) }, upper), null);
  assert.equal(shortAnswer({ correct_answer: '$\\frac{1}{2}$' }, upper), null);
});

test('match lists are taken out of the question text', () => {
  const question = { question: 'Match these.<br />P. one<br />Q. two<br />1. ek<br />2. do<br />3. not listed', items: { P: 'one', Q: 'two' }, matches: { 1: 'ek', 2: 'do' } };
  assert.equal(matchStem(question), 'Match these.<br />3. not listed');
});

test('extra fields travel only with uploaded questions', () => {
  assert.deepEqual(uploadFieldsOf({ dataset: 'core_en_hi', passage: 'x' }), {});
  assert.deepEqual(uploadFieldsOf({ dataset: 'arke_original', passage: 'x', correct_answer: 'y' }), { dataset: 'arke_original', passage: 'x' });
});

test('answer lines grow with marks', () => {
  assert.deepEqual([1, 2, 3, 5].map((marks) => answerLines('la', marks)), [1, 3, 5, 9]);
  assert.equal(answerLines('case', 1.5), 2);
  assert.equal(answerLines('la', 20), 12);
  for (const type of ['num', 'ord', 'sort', undefined]) assert.equal(answerLines(type, 5), 1);
});
