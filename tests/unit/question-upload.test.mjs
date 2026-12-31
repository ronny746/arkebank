// All questions here are invented for the tests; the repository is public.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAcrossFile, checkRecord, isImageName, isUploadKey, portalNumber, sheetRowToRecord, sheetTextToHtml, toBankQuestion, UPLOAD_TYPE_CODES, wholeCaseParts } from '../../src/lib/question-upload.ts';
import { UPLOAD_CHAPTERS } from '../../src/lib/upload-chapters.ts';
import { getQuestionTypeMatch, UPLOADED_ONLY_TYPES, NUMERIC_ANSWER_PATTERN } from '../../src/lib/question-types.ts';
import { renderContentToHtml } from '../../src/lib/math-html.ts';

const base = { format_version: '1.0', question_id: 'M6-01-L1-001', lang: 'en', class_std: 'Class 6', subject: 'Mathematics', chapter_no: 1, topic: 'Patterns in Mathematics', sub_topic: 'Test', level: 'L1', question_type: 'vsa', marks: 2, question: 'Why?', answer: 'Because.', solution: 'Working.', status: 'draft' };
const check = (changes) => checkRecord({ ...base, ...changes }, UPLOAD_CHAPTERS);
const codes = (changes) => check(changes).errors.map((issue) => issue.code);
const four = { option_a: 'w', option_b: 'x', option_c: 'y', option_d: 'z' };
const items = 'Order these.<br />P. one<br />Q. two<br />R. three<br />S. four';
const pairs = `${items}<br />1. a<br />2. b<br />3. c<br />4. d`;

const VALID = {
  mcq: { ...four, answer: 'B', marks: 1 }, msq: { ...four, answer: 'A, C' }, tf: { answer: 'False', marks: 1 }, fib: { question: 'a ____ b ____', answer: '1; 2', marks: 1 },
  mat: { question: pairs, answer: 'P-2, Q-1, R-4, S-3', marks: 1 }, ar: { answer: 'D', marks: 1 }, vsa: {}, sa: { marks: 3 }, la: { marks: 5 },
  case: { case_id: 'M6-01-C01', case_part: 1, passage: 'Story', marks: 1 }, pic: { question_image: 'M6-01-L1-001.png' }, err: {}, puz: { marks: 3 }, num: { answer: '-2.5', marks: 1 },
  ord: { question: items, answer: 'S, R, Q, P' }, sort: { answer: 'Big: a, b | Small: c' }, lab: { question_image: 'a.jpg', answer: 'P = root; Q = stem' }, draw: { solution_image: 'a.png' }, act: { marks: 3 },
};

test('every one of the 19 types has a valid form with no errors or warnings', () => {
  assert.equal(UPLOAD_TYPE_CODES.length, 19);
  for (const type of UPLOAD_TYPE_CODES) {
    const result = check({ question_type: type, ...VALID[type] });
    assert.deepEqual([result.errors, result.warnings], [[], []], type);
  }
});

test('answers are stored in a form the portal can mark', () => {
  const data = (type) => check({ question_type: type, ...VALID[type] }).question.answer_data;
  assert.deepEqual(data('msq'), ['A', 'C']);
  assert.equal(data('tf'), false);
  assert.deepEqual(data('mat'), { P: '2', Q: '1', R: '4', S: '3' });
  assert.deepEqual(data('sort'), { Big: ['a', 'b'], Small: ['c'] });
  assert.equal(data('num'), -2.5);
  assert.equal(data('vsa'), null);
});

test('small letters are accepted as option letters', () => {
  assert.equal(check({ question_type: 'mcq', ...VALID.mcq, answer: 'b' }).question.answer, 'B');
  assert.deepEqual(check({ question_type: 'MSQ', ...VALID.msq, answer: 'a, c' }).question.answer_data, ['A', 'C']);
});

test('a wrong answer format is reported for each type that can be marked', () => {
  const wrong = { mcq: ['E', 'answer_letter'], msq: ['A', 'answer_letters'], tf: ['Maybe', 'answer_true_false'], fib: ['1', 'answer_blanks'], mat: ['P-2, Q-2, R-4, S-3', 'answer_pairs'], num: ['5 cm', 'answer_number'], ord: ['S, R, Q', 'answer_order'], sort: ['a, b', 'answer_groups'], lab: ['root', 'answer_labels'] };
  for (const [type, [answer, code]] of Object.entries(wrong)) assert.deepEqual(codes({ question_type: type, ...VALID[type], answer }), [code], type);
});

test('rows that do not belong together are caught', () => {
  assert.deepEqual(codes({ question_id: 'M7-01-L1-001' }), ['id_mismatch']);
  assert.deepEqual(codes({ question_id: 'Q1' }), ['id_format']);
  assert.deepEqual(codes({ question_id: 'M6-01-L1-0001' }), ['id_format']);
  assert.deepEqual(codes({ topic: 'Patterns in maths' }), ['chapter_unknown']);
  assert.deepEqual(codes({ class_std: 'constructor' }), ['not_in_list', 'id_mismatch']);
  assert.deepEqual(codes({ passage: 'Story' }), ['case_only']);
  assert.deepEqual(codes({ option_a: 'x' }), ['options_not_used']);
  assert.deepEqual(codes({ question_type: 'pic' }), ['image_required']);
  assert.deepEqual(codes({ difficulty: '3' }), ['derived_mismatch']);
  assert.deepEqual(codes({ solution: '' }), ['required']);
});

test('approval needs a named teacher', () => {
  assert.deepEqual(codes({ status: 'approved' }), ['checked_by_required']);
  assert.deepEqual(codes({ status: 'approved', checked_by: 'A Teacher' }), []);
});

test('objects cannot pass as text, so no query operator can be stored', () => {
  assert.equal(check({ question: { $gt: '' } }).question, null);
  assert.equal(checkRecord(null, UPLOAD_CHAPTERS).question, null);
});

test('picture names cannot leave the picture folder', () => {
  for (const name of ['../a.png', 'a/b.png', '.a.png', 'a.svg', 'a.png.html', 'a..png', '%2e.png', '']) assert.equal(isImageName(name), false, name);
  assert.equal(isImageName('M6-01-L1-192-s.png'), true);
});

test('repeated IDs and broken cases are found across the file; Hindi may share an ID', () => {
  const part = (n, extra = {}) => check({ question_type: 'case', ...VALID.case, case_part: n, question_id: `M6-01-L1-00${n}`, ...extra }).question;
  const found = (list) => [...checkAcrossFile(list).values()].flat().map((issue) => issue.code);
  assert.deepEqual(found([part(1), part(2), part(3)]), []);
  assert.deepEqual(found([part(1), part(3)]), ['case_parts']);
  assert.deepEqual(found([part(1), part(2, { passage: 'Other' })]), ['case_passage']);
  assert.deepEqual(found([check({}).question, check({}).question]), ['duplicate']);
  assert.deepEqual(found([check({}).question, check({ lang: 'hi' }).question]), []);
});

test('sheet text: fractions, tables and new lines', () => {
  assert.equal(sheetTextToHtml('Add 3/4 and 2 1/3'), 'Add $\\frac{3}{4}$ and $2\\frac{1}{3}$');
  assert.equal(sheetTextToHtml('On 12/05/2026 at 40 km/h'), 'On 12/05/2026 at 40 km/h');
  assert.equal(sheetTextToHtml('$\\frac{1}{2}$ in 2025 1/3'), '$\\frac{1}{2}$ in 2025 $\\frac{1}{3}$');
  assert.equal(sheetTextToHtml('Read:\n| Day | Rain |\n| Mon | 4 |\nWhy?'), 'Read:<table><tr><td>Day</td><td>Rain</td></tr><tr><td>Mon</td><td>4</td></tr></table>Why?');
});

test('sheet rows: empty rows are skipped, booleans and dates are handled', () => {
  assert.equal(sheetRowToRecord({ 'Question ID': null }), null);
  assert.equal(sheetRowToRecord({ Answer: true, Type: 'TF' }).record.answer, 'True');
  assert.deepEqual(sheetRowToRecord({ Answer: new Date() }).errors, [{ code: 'excel_date', field: 'answer' }]);
  const { record } = sheetRowToRecord({ Class: 6, Language: 'Hindi', Type: 'FIB', 'Also accept': '8; eight', Answer: '3/4' });
  assert.deepEqual([record.class_std, record.lang, record.also_accept, record.answer], ['Class 6', 'hi', ['8', 'eight'], '3/4']);
});

test('bank copies are found by the generator filters that already exist', () => {
  const bank = (type) => toBankQuestion(check({ question_type: type, ...VALID[type] }).question, (name) => `/i/${name}`);
  assert.equal(bank('mcq').correct_option, 'B');
  assert.equal(bank('mcq').correct_answer, 'x');
  assert.deepEqual(bank('tf').options.map((option) => option.text), ['True', 'False']);
  assert.equal(bank('tf').correct_option, 'B');
  assert.match(bank('num').correct_answer, new RegExp(NUMERIC_ANSWER_PATTERN));
  assert.deepEqual([bank('num').options, bank('num').correct_option], [[], '']);
  assert.ok(getQuestionTypeMatch('mcq').question_type.$nin.includes(bank('tf').question_type));
  assert.deepEqual([...UPLOADED_ONLY_TYPES].sort(), UPLOAD_TYPE_CODES.filter((type) => type !== 'mcq').sort());
});

test('bank copies of written types keep the model answer and never a letter', () => {
  const bank = (type, extra = {}) => toBankQuestion(check({ question_type: type, ...VALID[type], ...extra }).question, (name) => name);
  for (const type of UPLOAD_TYPE_CODES.filter((code) => !['mcq', 'msq', 'tf', 'ar'].includes(code))) {
    const row = bank(type);
    assert.equal(row.correct_option, '', type);
    assert.ok(row.correct_answer, type);
    assert.deepEqual(row.options, [], type);
  }
  assert.match(bank('msq').correct_option, /^[A-D](, ?[A-D])+$/);
  assert.ok(bank('mat').items && bank('mat').matches);
  assert.equal(bank('case').case_part, 1);
});

test('a case reaches papers only when every part is approved', () => {
  const part = (n, extra = {}) => ({ ...check({ question_type: 'case', ...VALID.case, case_part: n, question_id: `M6-01-L1-00${n}` }).question, status: 'approved', ...extra });
  assert.deepEqual(wholeCaseParts([part(2), part(1)]).map((row) => row.case_part), [1, 2]);
  assert.deepEqual(wholeCaseParts([part(1), part(2, { status: 'checked' })]), []);
  assert.deepEqual(wholeCaseParts([part(1), part(3)]), []);
  assert.deepEqual(wholeCaseParts([part(1), part(2, { passage: 'Other' })]), []);
  // Each language is a case of its own.
  assert.equal(wholeCaseParts([part(1), part(1, { lang: 'hi', status: 'draft' })]).length, 1);
});

test('portal numbers are unique per question and shared by both languages', () => {
  const ids = ['M6-01-L1-001', 'S6-01-L1-001', 'M7-01-L1-001', 'M6-10-L1-001', 'M6-01-L2-001', 'M6-01-L1-1000'];
  assert.equal(new Set(ids.map(portalNumber)).size, ids.length);
});

test('tables render, but only as bare tags', () => {
  assert.match(renderContentToHtml('<table><tr><td>4</td></tr></table>'), /<table><tr><td>4<\/td>/);
  assert.doesNotMatch(renderContentToHtml('<table onclick=x><td style=y>'), /<table|<td/);
});

test('very long answers are checked in linear time', () => {
  const started = performance.now();
  const spaces = ' '.repeat(200000);
  assert.ok(codes({ question_type: 'lab', question_image: 'a.png', answer: `P=a${spaces}b` }).includes('too_long'));
  assert.ok(codes({ question_type: 'ord', question: `P.${spaces}x`, answer: 'P' }).includes('too_long'));
  assert.ok(performance.now() - started < 500);
});

test('Class 9 to 12: longer class numbers and the science subjects', () => {
  const record = (id, class_std, subject, chapter_no, topic, extra = {}) => checkRecord({ ...base, question_id: id, class_std, subject, chapter_no, topic, ...extra }, UPLOAD_CHAPTERS);
  const good = [
    ['M9-03-L1-001', 'Class 9', 'Mathematics', 3, 'The World of Numbers'],
    ['S10-13-L1-001', 'Class 10', 'Science', 13, 'Our Environment'],
    ['P11-07-L1-001', 'Class 11', 'Physics', 7, 'Gravitation'],
    ['C12-04-L1-001', 'Class 12', 'Chemistry', 4, 'The d- and f-Block Elements'],
    ['B12-13-L1-001', 'Class 12', 'Biology', 13, 'Biodiversity and Conservation'],
  ];
  for (const row of good) {
    assert.deepEqual(record(...row).errors, [], row[0]);
    assert.equal(isUploadKey(`${row[0]}_hi`), true);
  }
  const code = (...row) => record(...row).errors.map((error) => error.code);
  assert.deepEqual(code('C11-07-L1-001', 'Class 11', 'Physics', 7, 'Gravitation'), ['id_mismatch']);
  assert.deepEqual(code('M13-03-L1-001', 'Class 9', 'Mathematics', 3, 'The World of Numbers'), ['id_format']);
  assert.deepEqual(code('P9-01-L1-001', 'Class 9', 'Physics', 1, 'Units and Measurements'), ['not_in_list']);
  assert.deepEqual(record('B11-08-L1-001', 'Class 11', 'Biology', 8, 'Cell: The Unit of Life', { question_type: 'case', ...VALID.case, case_id: 'B11-08-C01', marks: 1 }).errors.filter((error) => error.field === 'case_id'), []);
  assert.equal(isUploadKey('M13-01-L1-001_en'), false);
  assert.equal(isUploadKey('M6-01-L1-001'), false);
});

test('portal numbers never clash and the old ones do not move', () => {
  assert.equal(portalNumber('M6-01-L1-001'), 9160110001);
  assert.equal(portalNumber('S8-13-L3-1000'), 9281331000);
  const numbers = Object.entries(UPLOAD_CHAPTERS).flatMap(([name, subjects]) => Object.entries(subjects).flatMap(([subject, list]) => Object.keys(list).flatMap((no) => ['1', '2', '3'].flatMap((level) => ['001', '100', '1000'].map((n) => portalNumber(`${subject[0]}${name.slice(6)}-${no.padStart(2, '0')}-L${level}-${n}`))))));
  assert.equal(new Set(numbers).size, numbers.length);
});
