import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitReached, LIMIT_CHOICES, monthKey, NO_LIMITS, readDatasets, readEmail, readLimits, readName, readPermissions, usedThisMonth } from '../../src/lib/access-rules.ts';
import { ACTIVITY_ACTIONS } from '../../src/lib/activity-actions.ts';
import { hashPassword, newPassword, newSessionKey, passwordMatches } from '../../src/lib/passwords.ts';
import { applyTenantDatasetScope, isDatasetHiddenForTenant, tenantDatasets, tenantHiddenDatasets } from '../../src/lib/tenant.ts';
import en from '../../src/locales/en.json' with { type: 'json' };

const member = { tenantId: 'arke', datasets: ['core_en_hi', 'pyq'] };

test('browsing everything gives a user only their own datasets', () => {
  assert.deepEqual(applyTenantDatasetScope({}, member, 'all'), { dataset: { $in: ['core_en_hi', 'pyq'] } });
  assert.deepEqual(applyTenantDatasetScope({}, member, undefined), { dataset: { $in: ['core_en_hi', 'pyq'] } });
  assert.deepEqual(applyTenantDatasetScope({}, member, { $ne: null }), { dataset: { $in: ['core_en_hi', 'pyq'] } });
});

test('a user can pick their dataset but never another one', () => {
  assert.deepEqual(applyTenantDatasetScope({}, member, 'pyq'), { dataset: 'pyq' });
  for (const other of ['third_dataset', 'arke_original', 'testlypro', 'made_up']) assert.deepEqual(applyTenantDatasetScope({}, member, other), { dataset: { $in: [] } });
});

test('what a portal or a query hides stays hidden even when given to a user', () => {
  const given = { tenantId: 'arke', datasets: ['testlypro', 'arke_original', 'pyq'] };
  assert.deepEqual(applyTenantDatasetScope({}, given, 'testlypro'), { dataset: { $in: [] } });
  assert.deepEqual(applyTenantDatasetScope({}, given, 'all', ['arke_original']), { dataset: { $in: ['pyq'] } });
});

test('a user without datasets sees nothing, an administrator sees what they saw before', () => {
  assert.deepEqual(applyTenantDatasetScope({}, { tenantId: 'arke', datasets: [] }, 'all'), { dataset: { $in: [] } });
  assert.deepEqual(applyTenantDatasetScope({}, { tenantId: 'arke', datasets: null }, 'all'), applyTenantDatasetScope({}, 'arke', 'all'));
});

test('a single question follows the same rule, also when it has no dataset', () => {
  assert.equal(isDatasetHiddenForTenant(member, 'pyq'), false);
  assert.equal(isDatasetHiddenForTenant(member, 'third_dataset'), true);
  assert.equal(isDatasetHiddenForTenant(member, undefined), true);
  assert.equal(isDatasetHiddenForTenant({ tenantId: 'arke', datasets: null }, undefined), false);
  assert.deepEqual([...tenantHiddenDatasets(member)].sort(), ['arke_original', 'testlypro', 'third_dataset']);
});

test('an administrator can only give what the portal has', () => {
  assert.equal(tenantDatasets('arke').includes('testlypro'), false);
  assert.deepEqual(readDatasets(['pyq', 'core_en_hi', 'pyq'], tenantDatasets('arke')), ['core_en_hi', 'pyq']);
  for (const bad of [[], ['testlypro'], ['pyq', 'x'], 'pyq', null, [{ $ne: 1 }]]) assert.equal(readDatasets(bad, tenantDatasets('arke')), null);
});

test('permissions are off unless switched on with a real true', () => {
  assert.deepEqual(readPermissions(undefined), { upload: false, edit: false, exams: false });
  assert.deepEqual(readPermissions({ upload: 'true', edit: 1, exams: true, isAdmin: true }), { upload: false, edit: false, exams: true });
});

test('emails and names are cleaned or refused', () => {
  assert.equal(readEmail('  Teacher.One@Example.Test '), 'teacher.one@example.test');
  for (const bad of ['', 'a@b', 'a b@c.in', 'a:b@c.in', { $ne: 1 }, `${'a'.repeat(120)}@c.in`]) assert.equal(readEmail(bad), null);
  assert.equal(readName('  Asha   Rao '), 'Asha Rao');
  assert.equal(readName('   '), null);
});

test('passwords are random, stored as a salted hash and checked against it', async () => {
  const password = newPassword();
  assert.match(password, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  assert.notEqual(password, newPassword());
  assert.notEqual(newSessionKey(), newSessionKey());
  const [one, two] = await Promise.all([hashPassword(password), hashPassword(password)]);
  assert.notEqual(one, two);
  assert.equal(one.includes(password), false);
  assert.equal(await passwordMatches(password, one), true);
  for (const wrong of ['', `${password}x`, '123456', 'a'.repeat(5000)]) assert.equal(await passwordMatches(wrong, one), false);
  assert.equal(await passwordMatches(password, ''), false);
});

test('every activity has a text', () => {
  for (const action of ACTIVITY_ACTIONS) assert.ok(en[`activity.${action}`], action);
});

test('only a monthly limit from the list is taken, anything else is refused', () => {
  assert.deepEqual(readLimits(undefined), NO_LIMITS);
  assert.deepEqual(readLimits({ papers: 10 }), { papers: 10, exams: null });
  for (const count of LIMIT_CHOICES) assert.deepEqual(readLimits({ papers: count, exams: count }), { papers: count, exams: count });
  for (const bad of ['10', 7, 0, -5, NaN, '', false, { $gt: 0 }]) assert.equal(readLimits({ papers: bad }), null);
  assert.equal(readLimits('10'), null);
  assert.equal(readLimits([]), null);
});

test('the count starts again on the 1st, Indian time', () => {
  assert.equal(monthKey(new Date('2027-01-31T18:29:59Z')), '2027-01');
  assert.equal(monthKey(new Date('2027-01-31T18:30:00Z')), '2027-02');
  const usage = { month: '2027-01', papers: 5, exams: 2 };
  assert.deepEqual(usedThisMonth(usage, new Date('2027-01-20T00:00:00Z')), { papers: 5, exams: 2 });
  assert.deepEqual(usedThisMonth(usage, new Date('2027-02-02T00:00:00Z')), { papers: 0, exams: 0 });
  assert.deepEqual(usedThisMonth(undefined, new Date()), { papers: 0, exams: 0 });
});

test('a limit stops at its number and no limit never stops', () => {
  const limits = { papers: 5, exams: null };
  assert.equal(limitReached({ limits, used: { papers: 4, exams: 0 } }, 'papers'), false);
  assert.equal(limitReached({ limits, used: { papers: 5, exams: 0 } }, 'papers'), true);
  assert.equal(limitReached({ limits, used: { papers: 0, exams: 999 } }, 'exams'), false);
});
