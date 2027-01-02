import type { Limits, Permissions, Used } from '@/lib/access-rules';
import type { ActivityAction } from '@/lib/activity-actions';

export type Quota = { limits: Limits; used: Used };
export type Member = Quota & { email: string; name: string; datasets: string[]; can: Permissions; active: boolean; createdAt: string; lastActiveAt: string | null };
export type MemberList = { users: Member[]; datasets: string[]; admins: string[] };
export type ActivityRow = { id: string; email: string; action: ActivityAction; detail: Record<string, string | number>; at: string };
export type ActivityPage = { activity: ActivityRow[]; more: boolean; totals: Partial<Record<ActivityAction, number>> };

/** What the signed-in person may do, as /api/auth/me reports it. */
export type PortalProfile = { email: string; name?: string; can?: Permissions; isAdmin?: boolean; isManager?: boolean; hiddenDatasets?: string[] };

const whenFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export const showTime = (value: string) => whenFormat.format(new Date(value));
