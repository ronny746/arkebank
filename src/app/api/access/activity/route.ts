import { ObjectId } from 'mongodb';
import { NextResponse } from 'next/server';
import { authorize, authorizeManager } from '@/lib/access';
import { readEmail } from '@/lib/access-rules';
import { activityLog, recordActivity } from '@/lib/activity';
import { t } from '@/lib/i18n';
import { connectToDatabase } from '@/lib/mongodb';

const PAGE_SIZE = 50;
const refuse = (key: Parameters<typeof t>[0], status: number) => NextResponse.json({ success: false, error: t(key) }, { status });

/** Newest first. `email` narrows it to one person, `before` continues a list. */
export async function GET(req: Request) {
  const manager = await authorizeManager(req);
  if (!manager) return refuse('api.access.managerOnly', 403);
  const params = new URL(req.url).searchParams;
  const email = params.get('email') ? readEmail(params.get('email')) : null;
  const before = params.get('before');
  if ((params.get('email') && !email) || (before && !ObjectId.isValid(before))) return refuse('api.access.badRequest', 400);
  try {
    const { db } = await connectToDatabase();
    const scope = { tenantId: manager.tenantId, ...(email ? { email } : {}) };
    const [rows, totals] = await Promise.all([
      activityLog(db).find({ ...scope, ...(before ? { _id: { $lt: new ObjectId(before) } } : {}) }).sort({ _id: -1 }).limit(PAGE_SIZE + 1).toArray(),
      // Only the first page shows the totals.
      before ? [] : activityLog(db).aggregate<{ _id: string; n: number }>([{ $match: scope }, { $group: { _id: '$action', n: { $sum: 1 } } }]).toArray(),
    ]);
    return NextResponse.json({
      success: true, more: rows.length > PAGE_SIZE,
      activity: rows.slice(0, PAGE_SIZE).map(({ _id, email: who, action, detail, at }) => ({ id: String(_id), email: who, action, detail, at })),
      totals: Object.fromEntries(totals.map((row) => [row._id, row.n])),
    });
  } catch (error) {
    console.error('Activity list error:', error);
    return refuse('api.access.failed', 500);
  }
}

/** Printing happens in the browser, so the page has to report it. Nothing else may be reported. */
export async function POST(req: Request) {
  const user = await authorize(req);
  if (!user) return refuse('api.access.unauthorized', 401);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const action = body?.action;
  if (action !== 'paper_printed' && action !== 'solutions_printed') return refuse('api.access.badRequest', 400);
  const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
  recordActivity(user, action, { title: text(body?.title), class_std: text(body?.class_std), subject: text(body?.subject), count: Number.isSafeInteger(body?.count) ? Number(body?.count) : undefined });
  return NextResponse.json({ success: true });
}
