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
