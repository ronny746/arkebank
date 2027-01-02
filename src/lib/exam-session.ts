// What a student's browser sends during an exam. Nobody signs in to take one,
// so nothing here may be trusted to have the right shape.

/**
 * The two secrets that open one attempt. Only plain strings count: an object
 * would reach the database as an operator such as `$ne` and match somebody
 * else's attempt.
 */
export function readSession(body: unknown): { id: string; sessionToken: string } | null {
  const { attemptId, sessionToken } = (body ?? {}) as Record<string, unknown>;
  return typeof attemptId === 'string' && attemptId && typeof sessionToken === 'string' && sessionToken ? { id: attemptId, sessionToken } : null;
}

/** Question id to answer, text only: one odd value would break the teacher's analysis page. */
export function readAnswers(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

export function readViolations(value: unknown): { tabSwitches: number; fullScreenExits: number } | null {
  if (!value || typeof value !== 'object') return null;
  const { tabSwitches, fullScreenExits } = value as Record<string, unknown>;
  const count = (item: unknown) => (typeof item === 'number' && Number.isFinite(item) ? Math.max(0, item) : 0);
  return { tabSwitches: count(tabSwitches), fullScreenExits: count(fullScreenExits) };
}
