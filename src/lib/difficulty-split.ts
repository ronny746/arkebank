// Shared by the paper-generation API and Paper Studio so the browser predicts
// exactly the per-level counts the server will sample.

export type DifficultyLevel = 'easy' | 'medium' | 'hard';
export const DIFFICULTY_LEVELS: DifficultyLevel[] = ['easy', 'medium', 'hard'];

// `planned` is the count before auto-fill moved questions between levels.
export type LevelAvailability = { needed: number; available: number; planned?: number };
export type DifficultyAvailability = {
  requested: number;
  levels: Record<DifficultyLevel, LevelAvailability>;
  /** Auto-fill only: questions no level of the scope can supply. */
  missing?: number;
};

// Nearest level first. Decides both which level fills a gap and which slider
// gives way when another one moves.
export const NEAREST_LEVELS: Record<DifficultyLevel, DifficultyLevel[]> = {
  easy: ['medium', 'hard'],
  medium: ['easy', 'hard'],
  hard: ['medium', 'easy'],
};

/**
 * Sets one level and lets the nearest level absorb the change, so the split
 * always totals 100. Only one other level moves (unless it hits 0), which means
 * setting Easy and Tough never disturbs each other.
 */
export function moveSplit(split: Record<DifficultyLevel, number>, level: DifficultyLevel, rawValue: number): Record<DifficultyLevel, number> {
  const value = Math.min(100, Math.max(0, Math.round(rawValue) || 0));
  const [first, second] = NEAREST_LEVELS[level];
  const rest = 100 - value;
  const secondValue = Math.min(split[second], rest);
  return { ...split, [level]: value, [second]: secondValue, [first]: rest - secondValue };
}

/**
 * Auto-fill: covers each level's gap from the nearest level with spare
 * questions. A gap nothing can cover stays on its own level, so the counts
 * still sum to the request.
 */
export function fillTargets(targets: Record<DifficultyLevel, number>, available: Record<DifficultyLevel, number>): Record<DifficultyLevel, number> {
  const filled = { ...targets };
  for (const level of DIFFICULTY_LEVELS) filled[level] = Math.min(targets[level], available[level]);
  const unfilled = { easy: 0, medium: 0, hard: 0 };
  for (const level of DIFFICULTY_LEVELS) {
    let gap = Math.max(0, targets[level] - available[level]);
    for (const from of NEAREST_LEVELS[level]) {
      const moved = Math.min(gap, available[from] - filled[from]);
      filled[from] += moved;
      gap -= moved;
    }
    unfilled[level] = gap;
  }
  for (const level of DIFFICULTY_LEVELS) filled[level] += unfilled[level];
  return filled;
}

/**
 * Largest-remainder allocation: turns integer percentages into question counts
 * that always sum to `count`.
 */
export function allocateDifficultyTargets(count: number, ratios: number[]): number[] {
  const exact = ratios.map((ratio) => (count * ratio) / 100);
  const targets = exact.map(Math.floor);
  let remaining = count - targets.reduce((sum, target) => sum + target, 0);
  [...exact.keys()]
    .sort((a, b) => (exact[b] - Math.floor(exact[b])) - (exact[a] - Math.floor(exact[a])))
    .forEach((index) => {
      if (remaining > 0) { targets[index] += 1; remaining -= 1; }
    });
  return targets;
}

/**
 * Finds the integer split (summing to 100) closest to the teacher's split whose
 * per-level counts all fit what the scope actually has. Returns null when the
 * scope cannot fill `count` questions at all.
 *
 * Brute force is intentional: 5,151 candidate splits × 3 levels is trivial and
 * guarantees the result round-trips through allocateDifficultyTargets exactly
 * (a proportional formula can be off by one after rounding).
 */
export function fitSplitToAvailability(
  count: number,
  desired: [number, number, number],
  available: [number, number, number],
): [number, number, number] | null {
  if (available.reduce((sum, value) => sum + value, 0) < count) return null;
  let best: [number, number, number] | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let easy = 0; easy <= 100; easy += 1) {
    for (let medium = 0; medium <= 100 - easy; medium += 1) {
      const split: [number, number, number] = [easy, medium, 100 - easy - medium];
      const targets = allocateDifficultyTargets(count, split);
      if (targets.some((target, index) => target > available[index])) continue;
      const distance = split.reduce((sum, value, index) => sum + Math.abs(value - desired[index]), 0);
      if (distance < bestDistance) { best = split; bestDistance = distance; }
    }
  }
  return best;
}

export function hasShortfall(availability: DifficultyAvailability): boolean {
  return DIFFICULTY_LEVELS.some((level) => availability.levels[level].available < availability.levels[level].needed);
}
