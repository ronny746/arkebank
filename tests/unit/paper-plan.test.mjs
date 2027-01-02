import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSubjectPlan, planTotal, planSlices, splitEvenly, withoutPicked } from '../../src/lib/paper-plan.ts';
import { allocateDifficultyTargets } from '../../src/lib/difficulty-split.ts';

const base = { competitive: true, assessmentType: 'full', total: 25, questionType: 'mcq' };

test('T1: NEET full is exactly 45 / 45 / 90 in exam order', () => {
  const plan = buildSubjectPlan({ ...base, competitiveExam: 'NEET', subjects: ['Biology', 'Physics', 'Chemistry'] });
  assert.deepEqual(plan.map((entry) => [entry.subject, entry.count]), [['Physics', 45], ['Chemistry', 45], ['Biology', 90]]);
  assert.equal(planTotal(plan), 180);
});

test('T1: NEET part P+C is 45 / 45', () => {
  const plan = buildSubjectPlan({ ...base, competitiveExam: 'NEET', assessmentType: 'part', subjects: ['Chemistry', 'Physics'] });
  assert.deepEqual(plan.map((entry) => entry.count), [45, 45]);
});

test('T1 + T6: JEE Main full with Mix is 25 per subject as 20 MCQ + 5 numerical', () => {
  const plan = buildSubjectPlan({ ...base, competitiveExam: 'JEE Main', questionType: 'all', subjects: ['Mathematics', 'Physics', 'Chemistry'] });
  assert.deepEqual(plan.map((entry) => entry.subject), ['Physics', 'Chemistry', 'Mathematics']);
  for (const entry of plan) {
    assert.equal(entry.count, 25);
    assert.deepEqual(planSlices(entry, 'all'), [{ format: 'mcq', count: 20 }, { format: 'numerical', count: 5 }]);
  }
  assert.equal(planTotal(plan), 75);
});

test('T6: JEE Main with MCQ only keeps one MCQ slice per subject', () => {
  const plan = buildSubjectPlan({ ...base, competitiveExam: 'JEE Main', questionType: 'mcq', subjects: ['Physics'] });
  assert.deepEqual(planSlices(plan[0], 'mcq'), [{ format: 'mcq', count: 25 }]);
});

test('T1: JEE Advanced part is 18 per subject', () => {
  const plan = buildSubjectPlan({ ...base, competitiveExam: 'JEE Advanced', assessmentType: 'part', subjects: ['Physics', 'Mathematics'] });
  assert.deepEqual(plan.map((entry) => entry.count), [18, 18]);
});

test('T3: school full syllabus honours the teacher count (35, not 50)', () => {
  const plan = buildSubjectPlan({ competitive: false, assessmentType: 'full', subjects: ['Physics'], total: 35, questionType: 'all' });
  assert.equal(planTotal(plan), 35);
});

test('T8: competitive chapter test honours a custom count', () => {
  const plan = buildSubjectPlan({ ...base, competitiveExam: 'NEET', assessmentType: 'chapter', subjects: ['Biology'], total: 20 });
  assert.deepEqual(plan, [{ subject: 'Biology', count: 20 }]);
});

test('T1: school multi-subject paper splits the total evenly', () => {
  const plan = buildSubjectPlan({ competitive: false, assessmentType: 'part', subjects: ['Physics', 'Chemistry', 'Mathematics'], total: 30, questionType: 'all' });
  assert.deepEqual(plan.map((entry) => entry.count), [10, 10, 10]);
  assert.deepEqual(splitEvenly(31, 3), [11, 10, 10]);
});

test('T2: the difficulty split holds inside every subject', () => {
  const plan = buildSubjectPlan({ ...base, competitiveExam: 'NEET', subjects: ['Physics', 'Chemistry', 'Biology'] });
  const biology = allocateDifficultyTargets(plan[2].count, [30, 50, 20]);
  assert.deepEqual(biology, [27, 45, 18]);
});

test('no subjects gives an empty plan (pooled fallback is the caller’s job)', () => {
  assert.deepEqual(buildSubjectPlan({ competitive: false, assessmentType: 'chapter', subjects: [], total: 10, questionType: 'all' }), []);
});

test('a top-up counts what is already in the paper, per subject and section', () => {
  const plan = buildSubjectPlan({ ...base, competitiveExam: 'JEE Main', subjects: ['Physics', 'Chemistry', 'Mathematics'], questionType: 'all' });
  const picked = [...Array(3).fill({ subject: 'Physics', format: 'mcq' }), { subject: 'Physics', format: 'numerical' }];
  const rest = withoutPicked(plan, picked, 71);
  assert.equal(planTotal(rest), 71);
  assert.deepEqual(rest[0], { subject: 'Physics', count: 21, formats: { mcq: 17, numerical: 4 } });
  assert.equal(rest[1].count, 25);
  // Too many of one subject, or of another one: the total still holds.
  for (const subject of ['Physics', 'Biology']) {
    const over = withoutPicked(plan, Array(30).fill({ subject, format: 'mcq' }), 45);
    assert.equal(planTotal(over), 45);
    for (const entry of over) assert.equal(entry.count, entry.formats.mcq + entry.formats.numerical);
  }
  const school = buildSubjectPlan({ competitive: false, assessmentType: 'part', subjects: ['A', 'B'], total: 20, questionType: 'all' });
  assert.deepEqual(withoutPicked(school, Array(4).fill({ subject: 'A', format: 'mcq' }), 16).map((entry) => entry.count), [6, 10]);
});
