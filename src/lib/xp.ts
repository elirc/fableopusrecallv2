export type Rating = 1 | 2 | 3 | 4;

const RATING_MULTIPLIER: Record<Rating, number> = { 1: 0.25, 2: 0.75, 3: 1, 4: 1.25 };
const DIFFICULTY_MULTIPLIER: Record<number, number> = { 1: 1, 2: 1.25, 3: 1.5 };

export function xpForReview(rating: Rating, difficulty: number): number {
  const d = DIFFICULTY_MULTIPLIER[difficulty] ?? 1;
  return Math.round(10 * RATING_MULTIPLIER[rating] * d);
}

export function levelForXp(xp: number): number {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1;
}

/** Minimum XP at which `level` starts. */
export function xpForLevel(level: number): number {
  const l = Math.max(1, Math.floor(level));
  return (l - 1) * (l - 1) * 100;
}

export function levelProgress(xp: number): { level: number; into: number; needed: number } {
  const level = levelForXp(xp);
  const start = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return { level, into: xp - start, needed: next - start };
}
