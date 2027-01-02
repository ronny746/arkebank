import { portalUserId, portalUsers, type AuthUser } from '@/lib/access';
import { monthKey, type Limited } from '@/lib/access-rules';
import { connectToDatabase } from '@/lib/mongodb';

/**
 * Counts one new paper or exam for this month, unless the user has none left.
 * Check and count are one database step, so two at once cannot both take the
 * last one. Gives back an undo for when the save itself fails, or null when
 * the limit is reached. Administrators are never counted.
 */
export async function claimOne(user: AuthUser, what: Limited): Promise<(() => Promise<void>) | null> {
  if (user.isAdmin) return async () => undefined;
  const { db } = await connectToDatabase();
  const _id = portalUserId(user.tenantId, user.email);
  const month = monthKey(new Date());
  const used = (name: Limited) => ({ $cond: [{ $eq: ['$usage.month', month] }, `$usage.${name}`, 0] });
  const limit = { $ifNull: [`$limits.${what}`, null] };
  const claimed = await portalUsers(db).updateOne(
    { _id, $expr: { $or: [{ $eq: [limit, null] }, { $lt: [used(what), limit] }] } },
    [{ $set: { usage: {
      month,
      papers: { $add: [used('papers'), what === 'papers' ? 1 : 0] },
      exams: { $add: [used('exams'), what === 'exams' ? 1 : 0] },
    } } }],
  );
  if (!claimed.matchedCount) return null;
  return async () => {
    await portalUsers(db).updateOne({ _id, 'usage.month': month, [`usage.${what}`]: { $gt: 0 } }, { $inc: { [`usage.${what}`]: -1 } });
  };
}
