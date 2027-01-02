import { NextResponse } from 'next/server';
import { authorizeManager, memberAccess, portalUserId, portalUsers, type PortalUser } from '@/lib/access';
import { readDatasets, readEmail, readLimits, readName, readPermissions } from '@/lib/access-rules';
import { recordActivity } from '@/lib/activity';
import { t } from '@/lib/i18n';
import { connectToDatabase } from '@/lib/mongodb';
import { hashPassword, newPassword, newSessionKey } from '@/lib/passwords';
import { tenantAdminEmails, tenantDatasets } from '@/lib/tenant';

const refuse = (key: Parameters<typeof t>[0], status: number) => NextResponse.json({ success: false, error: t(key) }, { status });
const failed = (error: unknown) => {
  console.error('User access error:', error);
  return refuse('api.access.failed', 500);
};

/** Never includes the password hash or the session key. */
const publicUser = (user: PortalUser) => {
  const { email, name, datasets, can, limits, used } = memberAccess(user);
  return { email, name, datasets, can, limits, used, active: user.active, createdAt: user.createdAt, lastActiveAt: user.lastActiveAt };
};

export async function GET(req: Request) {
  const manager = await authorizeManager(req);
  if (!manager) return refuse('api.access.managerOnly', 403);
  try {
    const { db } = await connectToDatabase();
    const users = await portalUsers(db).find({ tenantId: manager.tenantId }).sort({ active: -1, name: 1 }).toArray();
    return NextResponse.json({ success: true, users: users.map(publicUser), datasets: tenantDatasets(manager.tenantId), admins: tenantAdminEmails(manager.tenantId) });
  } catch (error) { return failed(error); }
}

/** Adds one user. Their password is in this answer only; the database keeps a hash. */
export async function POST(req: Request) {
  const manager = await authorizeManager(req);
  if (!manager) return refuse('api.access.managerOnly', 403);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const email = readEmail(body?.email);
  const name = readName(body?.name);
  const datasets = readDatasets(body?.datasets, tenantDatasets(manager.tenantId));
  if (!email) return refuse('api.access.badEmail', 400);
  if (!name) return refuse('api.access.badName', 400);
  if (!datasets) return refuse('api.access.badDatasets', 400);
  const limits = readLimits(body?.limits);
  if (!limits) return refuse('api.access.badLimits', 400);
  // An administrator's access comes from the server settings, not from here.
  if (tenantAdminEmails(manager.tenantId).includes(email)) return refuse('api.access.isAdmin', 409);
  try {
    const password = newPassword();
    const now = new Date();
    const user: PortalUser = {
      _id: portalUserId(manager.tenantId, email), tenantId: manager.tenantId, email, name, datasets,
      can: readPermissions(body?.can), limits, active: true,
      password: await hashPassword(password), sessionKey: newSessionKey(), loginFails: 0, loginWindowEnds: null,
      createdBy: manager.email, createdAt: now, updatedAt: now, lastActiveAt: null,
    };
    const { db } = await connectToDatabase();
    try {
      await portalUsers(db).insertOne(user);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) return refuse('api.access.exists', 409);
      throw error;
    }
    recordActivity(manager, 'user_created', { target: email });
    return NextResponse.json({ success: true, user: publicUser(user), password }, { status: 201 });
  } catch (error) { return failed(error); }
}

/**
 * Changes one user: `save` (name, datasets, permissions, limits), `enable`, `disable`
 * or `reset` (new password). All of it applies from their very next click.
 */
export async function PATCH(req: Request) {
  const manager = await authorizeManager(req);
  if (!manager) return refuse('api.access.managerOnly', 403);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const email = readEmail(body?.email);
  if (!body || !email) return refuse('api.access.badEmail', 400);
  try {
    const { db } = await connectToDatabase();
    const change = async (set: Partial<PortalUser>) => portalUsers(db).findOneAndUpdate(
      { _id: portalUserId(manager.tenantId, email) }, { $set: { ...set, updatedAt: new Date() } }, { returnDocument: 'after' },
    );
    if (body.action === 'save') {
      const name = readName(body.name);
      const datasets = readDatasets(body.datasets, tenantDatasets(manager.tenantId));
      if (!name) return refuse('api.access.badName', 400);
      if (!datasets) return refuse('api.access.badDatasets', 400);
      // A page opened before limits existed sends none: keep what is stored.
      const limits = body.limits === undefined ? undefined : readLimits(body.limits);
      if (limits === null) return refuse('api.access.badLimits', 400);
      const user = await change({ name, datasets, can: readPermissions(body.can), ...(limits ? { limits } : {}) });
      if (!user) return refuse('api.access.missing', 404);
      recordActivity(manager, 'user_changed', { target: email });
      return NextResponse.json({ success: true, user: publicUser(user) });
    }
    if (body.action === 'enable' || body.action === 'disable') {
      const active = body.action === 'enable';
      // A new key also ends every open sign-in, so turning someone back on
      // does not revive an old one.
      const user = await change({ active, sessionKey: newSessionKey() });
      if (!user) return refuse('api.access.missing', 404);
      recordActivity(manager, active ? 'user_enabled' : 'user_disabled', { target: email });
      return NextResponse.json({ success: true, user: publicUser(user) });
    }
    if (body.action === 'reset') {
      const password = newPassword();
      const user = await change({ password: await hashPassword(password), sessionKey: newSessionKey(), loginFails: 0, loginWindowEnds: null });
      if (!user) return refuse('api.access.missing', 404);
      recordActivity(manager, 'password_reset', { target: email });
      return NextResponse.json({ success: true, user: publicUser(user), password });
    }
    return refuse('api.access.badRequest', 400);
  } catch (error) { return failed(error); }
}
