import type { Db } from 'mongodb';
import { ALL_PERMISSIONS, NO_LIMITS, usedThisMonth, type DatasetAccess, type Limits, type Permissions, type Usage, type Used } from '@/lib/access-rules';
import { recordActivity } from '@/lib/activity';
import { readToken } from '@/lib/auth-token';
import { connectToDatabase } from '@/lib/mongodb';
import { passwordMatches } from '@/lib/passwords';
import { getTenantForRequest, tenantAdminEmails, tenantHiddenDatasets, userManagerEmails, type TenantId } from '@/lib/tenant';

/** People added from the Users & Access tab. Administrators come from the server settings instead. */
export type PortalUser = {
  _id: string; tenantId: TenantId; email: string; name: string;
  datasets: string[]; can: Permissions; active: boolean;
  /** Missing on users from before there were limits: no limit, nothing counted. */
  limits?: Limits; usage?: Usage;
  password: string; sessionKey: string;
  loginFails: number; loginWindowEnds: Date | null;
  createdBy: string; createdAt: Date; updatedAt: Date; lastActiveAt: Date | null;
};
export type AuthUser = DatasetAccess & {
  email: string; name: string; can: Permissions;
  /** Papers and exams per month, and how many were made in this one. */
  limits: Limits; used: Used;
  /** Sees everyone's papers and exams. A member sees only their own. */
  isAdmin: boolean;
  /** May open Users & Access. */
  isManager: boolean;
};

export const portalUsers = (db: Db) => db.collection<PortalUser>('portal_users');
export const portalUserId = (tenantId: TenantId, email: string) => `${tenantId}:${email}`;

const NOTHING_USED: Used = { papers: 0, exams: 0 };
export const adminAccess = (email: string, tenantId: TenantId, name = email): AuthUser => ({
  email, tenantId, name, datasets: null, can: ALL_PERMISSIONS, limits: NO_LIMITS, used: NOTHING_USED,
  isAdmin: true, isManager: tenantId === 'arke' && userManagerEmails().includes(email),
});
export const memberAccess = ({ email, tenantId, name, datasets, can, limits, usage }: PortalUser): AuthUser => ({
  email, tenantId, name, datasets, can, limits: limits || NO_LIMITS, used: usedThisMonth(usage, new Date()), isAdmin: false, isManager: false,
});

const ACTIVE_STEP_MS = 5 * 60 * 1000;

/**
 * The one check every private route starts with. It reads the user on each
 * request, so switching someone off or changing their datasets works at once
 * and not when their 7-day sign-in ends.
 */
export async function authorize(req: Request): Promise<AuthUser | null> {
  const token = readToken(req);
  if (!token) return null;
  const { email, tenantId } = token;
  if (tenantAdminEmails(tenantId).includes(email)) return adminAccess(email, tenantId);
  if (!token.sessionKey) return null;
  const { db } = await connectToDatabase();
  const user = await portalUsers(db).findOne({ _id: portalUserId(tenantId, email) });
  if (!user?.active || user.sessionKey !== token.sessionKey) return null;
  const now = new Date();
  if (!user.lastActiveAt || now.valueOf() - user.lastActiveAt.valueOf() > ACTIVE_STEP_MS) {
    portalUsers(db).updateOne({ _id: user._id }, { $set: { lastActiveAt: now } }).catch((error) => console.error('Last active not saved:', error));
  }
  return memberAccess(user);
}

export async function authorizeManager(req: Request): Promise<AuthUser | null> {
  const user = await authorize(req);
  return user?.isManager ? user : null;
}

/** Limits papers and exams to the person's own, unless they are an administrator. */
export const ownerQuery = (user: AuthUser): Record<string, unknown> => (user.isAdmin ? {} : { createdBy: user.email });

/** A member may only send out a paper they saved themself. */
export async function ownsPaper(user: AuthUser, id: unknown): Promise<boolean> {
  if (user.isAdmin) return true;
  if (typeof id !== 'string') return false;
  const { db } = await connectToDatabase();
  return Boolean(await db.collection('papers').findOne({ id, tenantId: user.tenantId, ...ownerQuery(user) }, { projection: { _id: 1 } }));
}

/** Cached answers differ by what the person may see, so this goes in the cache key. */
export const accessKey = (user: DatasetAccess) => (user.datasets ? `${user.tenantId}:only:${[...user.datasets].sort().join(',')}` : user.tenantId);

/** What the page needs to show the right tabs. The API checks everything again. */
export const profileOf = (user: AuthUser) => ({
  email: user.email, name: user.name, tenantId: user.tenantId, can: user.can, limits: user.limits, used: user.used,
  isAdmin: user.isAdmin, isManager: user.isManager, hiddenDatasets: tenantHiddenDatasets(user),
});

// The passwords are random and far too long to guess, so this only slows a
// flood down. A low number would let anyone lock a colleague out.
const MAX_LOGIN_FAILS = 20;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export type LoginResult = { user: PortalUser } | { refused: 'wrong' | 'locked' };
/** Counts the try before checking it, so parallel guesses cannot slip past the limit. */
export async function signInWithPassword(req: Request, email: string, password: string): Promise<LoginResult> {
  const { db } = await connectToDatabase();
  const users = portalUsers(db);
  const now = new Date();
  const user = await users.findOneAndUpdate({ _id: portalUserId(getTenantForRequest(req).id, email), active: true }, [{
    $set: {
      loginFails: { $cond: [{ $gt: ['$loginWindowEnds', now] }, { $add: ['$loginFails', 1] }, 1] },
      loginWindowEnds: { $cond: [{ $gt: ['$loginWindowEnds', now] }, '$loginWindowEnds', new Date(now.valueOf() + LOGIN_WINDOW_MS)] },
    },
  }], { returnDocument: 'after' });
  if (!user) return { refused: 'wrong' };
  if (user.loginFails > MAX_LOGIN_FAILS) return { refused: 'locked' };
  if (!(await passwordMatches(password, user.password))) {
    recordActivity(user, 'login_failed');
    return { refused: 'wrong' };
  }
  await users.updateOne({ _id: user._id }, { $set: { loginFails: 0, loginWindowEnds: null, lastActiveAt: now } });
  recordActivity(user, 'login');
  return { user };
}
