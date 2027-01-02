import type { Db, ObjectId } from 'mongodb';
import type { AuthUser } from '@/lib/access';
import type { ActivityAction } from '@/lib/activity-actions';
import { connectToDatabase } from '@/lib/mongodb';
import type { TenantId } from '@/lib/tenant';

type ActivityDetail = Record<string, unknown>;
export type ActivityRecord = { _id: ObjectId; tenantId: TenantId; email: string; action: ActivityAction; detail: Record<string, string | number>; at: Date };
export const activityLog = (db: Db) => db.collection<Omit<ActivityRecord, '_id'>>('activity_log');

/**
 * Notes what someone did. Never throws and is never waited for: a paper must
 * not fail because its log line did.
 */
export function recordActivity(user: Pick<AuthUser, 'email' | 'tenantId'>, action: ActivityAction, detail: ActivityDetail = {}): void {
  // Some of it comes from a request, and the activity list prints it: text and
  // numbers only, never an object.
  const clean = Object.fromEntries(Object.entries(detail)
    .filter((entry): entry is [string, string | number] => (typeof entry[1] === 'string' && entry[1] !== '') || Number.isFinite(entry[1]))
    .map(([key, value]) => [key, typeof value === 'string' ? value.slice(0, 200) : value]));
  connectToDatabase()
    .then(({ db }) => activityLog(db).insertOne({ tenantId: user.tenantId, email: user.email, action, detail: clean, at: new Date() }))
    .catch((error) => console.error('Activity not recorded:', error));
}
