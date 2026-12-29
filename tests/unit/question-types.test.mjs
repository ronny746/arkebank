import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getQuestionTypeMatch, NUMERIC_ANSWER_PATTERN, paperMarking, resolveQuestionNegativeMarks, UPLOADED_ONLY_TYPES } from '../../src/lib/question-types.ts';

const numeric = new RegExp(NUMERIC_ANSWER_PATTERN);

test('numerical answers are recognised as numbers', () => {
  for (const value of ['3', '1.0', '500.0', '-2', ' 7 ', '$5$', '$ 12.5 $']) assert.ok(numeric.test(value), value);
});

test('option text answers are not numerical', () => {
  for (const value of ['All of the above', 'Both $(B)$ and $(C)$', 'A', '3 m/s', '']) assert.ok(!numeric.test(value), value);
});

test('numerical match needs no choice content, no option key and a numeric answer (T6)', () => {
  const match = getQuestionTypeMatch('numerical');
  const json = JSON.stringify(match);
  assert.match(json, /"\$not":\{"\$elemMatch"/);
  assert.match(json, /correct_option/);
  assert.match(json, /correct_answer/);
});

test('MCQ match accepts image-only choices, not just option A text', () => {
  assert.deepEqual(getQuestionTypeMatch('mcq'), {
    options: { $elemMatch: { $or: [{ text: { $nin: ['', null] } }, { image: { $nin: ['', null] } }] } },
    question_type: { $nin: [...UPLOADED_ONLY_TYPES] },
  });
});

test('Mix has no format filter', () => {
  assert.deepEqual(getQuestionTypeMatch('all'), {});
});

test('uploaded types match exactly and never carry a penalty', () => {
  assert.deepEqual(getQuestionTypeMatch('vsa'), { question_type: 'vsa' });
  assert.equal(resolveQuestionNegativeMarks({ dataset: 'arke_original', options: [{ text: 'x' }], correct_option: 'A' }, 1), 0);
});

test('a paper states its marks only when every question shares them', () => {
  const q = (marks, negative_marks) => ({ marks, negative_marks });
  assert.deepEqual(paperMarking([q(1, 0), q(1, 0)]), { marks: 1, penalty: 0 });
  assert.deepEqual(paperMarking([q(4, 1), q('4', 1)]), { marks: 4, penalty: 1 });
  assert.deepEqual(paperMarking([q(4, 1), q(2, 0)]), { marks: null, penalty: null });
  // Same defaults as the badge printed beside a question.
  assert.deepEqual(paperMarking([{}]), { marks: 4, penalty: 1 });
});
