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

/** One box of the ARKE Original table. `parts` is how many questions one pick adds: a case brings all of its parts. */
export type MixStock = { type: string; marks: number; level: string; parts: number; available: number };

/**
 * Chooses how many of each type and marks to take so the paper gets exactly
 * `total` questions in the asked Easy/Moderate/Tough split. Every type gets a
 * fair turn. A level that runs out is covered by the nearest one. `start` holds
 * picks the teacher already typed; they are kept and count towards the split.
 * Returns one count per stock entry; the sum is lower only when nothing fits.
 */
export function planMix(stock: MixStock[], total: number, ratios: [number, number, number], start: number[] = []): number[] {
  const counts = stock.map((item, index) => Math.min(item.available, Math.max(0, start[index] || 0)));
  const byType = new Map<string, number>();
  const byLevel = [0, 0, 0];
  let left = total;
  const take = (index: number, count = 1) => {
    const { type, level, parts } = stock[index];
    byType.set(type, (byType.get(type) || 0) + parts * count);
    byLevel[Number(level) - 1] += parts * count;
    left -= parts * count;
  };
  counts.forEach((count, index) => { if (count) take(index, count); });

  // Takes up to `want` questions from one level, the least used type first.
  // Returns how many it could not take.
  const fill = (level: number, want: number): number => {
    let open = Math.min(want, left);
    const skipped = want - open;
    for (;;) {
      const next = stock.map((item, index) => ({ item, index }))
        .filter(({ item, index }) => Number(item.level) === level + 1 && item.parts <= open && counts[index] < item.available)
        .sort((a, b) => (byType.get(a.item.type) || 0) - (byType.get(b.item.type) || 0) || counts[a.index] - counts[b.index])[0];
      if (!next) return open + skipped;
      counts[next.index] += 1;
      open -= next.item.parts;
      take(next.index);
    }
  };
  const targets = allocateDifficultyTargets(total, ratios);
  const gaps = targets.map((target, level) => Math.max(0, fill(level, Math.max(0, target - byLevel[level]))));
  // What a level could not give comes from its neighbours, nearest first.
  for (const [level, name] of DIFFICULTY_LEVELS.entries()) {
    for (const from of NEAREST_LEVELS[name]) gaps[level] = fill(DIFFICULTY_LEVELS.indexOf(from), gaps[level]);
  }
  // Typed picks or whole cases can leave a few places the split cannot name.
  for (const level of [1, 0, 2]) fill(level, left);
  // Only cases are left and they are too big for the gap: put back a few single
  // questions picked here (never the teacher's own) so that one case fits.
  for (let index = 0; left > 0 && index < stock.length; index += 1) {
    const spare = stock[index].parts - left;
    const singles = stock.flatMap((item, at) => (item.parts === 1 ? Array<number>(Math.max(0, counts[at] - (start[at] || 0))).fill(at) : []));
    if (counts[index] >= stock[index].available || spare <= 0 || singles.length < spare) continue;
    for (const at of singles.slice(-spare)) { counts[at] -= 1; take(at, -1); }
    counts[index] += 1;
    take(index);
  }
  return counts;
}
