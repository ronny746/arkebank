// Who may see and do what in the portal. Pure, so the unit tests run the same
// code as the API.

/** Things an administrator switches on per user. Making papers needs none. */
export const PERMISSIONS = ['upload', 'edit', 'exams'] as const;
export type Permission = (typeof PERMISSIONS)[number];
export type Permissions = Record<Permission, boolean>;
export const ALL_PERMISSIONS: Permissions = { upload: true, edit: true, exams: true };

/** What one signed-in person may see. `datasets: null` means everything the portal has. */
export type DatasetAccess = { tenantId: 'arke' | 'prepzo'; datasets: string[] | null };

const plain = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '');

export function readEmail(value: unknown): string | null {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= 120 && /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email) ? email : null;
}

export const readName = (value: unknown): string | null => plain(value, 80) || null;

/** At least one dataset, all of them ones this portal may show. Null when not. */
export function readDatasets(value: unknown, allowed: readonly string[]): string[] | null {
  if (!Array.isArray(value) || !value.length || !value.every((item) => typeof item === 'string' && allowed.includes(item))) return null;
  return allowed.filter((id) => value.includes(id));
}

/** Only a real `true` switches a permission on. */
export const readPermissions = (value: unknown): Permissions =>
  Object.fromEntries(PERMISSIONS.map((name) => [name, (value as Record<string, unknown> | null | undefined)?.[name] === true])) as Permissions;

/** What a user may make only so often in one month. No number means no limit. */
export const LIMITED = ['papers', 'exams'] as const;
export type Limited = (typeof LIMITED)[number];
export type Limits = Record<Limited, number | null>;
export type Used = Record<Limited, number>;
export type Usage = Used & { month: string };
export const LIMIT_CHOICES = [5, 10, 15, 20, 25, 30, 50, 100] as const;
export const NO_LIMITS: Limits = { papers: null, exams: null };

/** Null when a number is not one on offer: a typo must never become "no limit". */
export function readLimits(value: unknown): Limits | null {
  const given = (value ?? {}) as Record<string, unknown>;
  if (typeof given !== 'object' || Array.isArray(given)) return null;
  const limits = { ...NO_LIMITS };
  for (const name of LIMITED) {
    const limit = given[name] ?? null;
    if (limit !== null && !(LIMIT_CHOICES as readonly unknown[]).includes(limit)) return null;
    limits[name] = limit as number | null;
  }
  return limits;
}

// Teachers are in India, so their month starts at midnight there.
const monthFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' });
export const monthKey = (at: Date): string => {
  const parts = monthFormat.formatToParts(at);
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}`;
};

/** An older month counts as nothing used, so no job has to reset anything. */
export const usedThisMonth = (usage: Usage | null | undefined, at: Date): Used =>
  (usage?.month === monthKey(at) ? { papers: usage.papers, exams: usage.exams } : { papers: 0, exams: 0 });

export const limitReached = (user: { limits: Limits; used: Used }, what: Limited): boolean => {
  const limit = user.limits[what];
  return limit !== null && user.used[what] >= limit;
};
