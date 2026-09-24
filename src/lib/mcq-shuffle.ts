/**
 * Deterministic MCQ choice shuffling (O10). Stored content has strong position and length cues
 * (answerIndex skewed to B/C, the correct option often the longest), so the session shows the
 * choices in a seeded order: stable while one card is on screen, different on the next review.
 */

/** mulberry32: tiny, fast 32-bit PRNG; plenty for shuffling four options. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seed used by the review session: changes after every grade because `reps` changes. */
export function mcqSeed(cardId: number, reps: number): number {
  return cardId * 1000 + reps;
}

export type Shuffled<T> = { choices: T[]; answerIndex: number };

/**
 * Fisher–Yates with a seeded PRNG. `answerIndex` is mapped through the permutation; an
 * out-of-range index (no answer key) stays -1. Pure: the input array is not mutated.
 */
export function shuffleChoices<T>(choices: readonly T[], answerIndex: number, seed: number): Shuffled<T> {
  const order = choices.map((_, i) => i);
  const rand = mulberry32(seed);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const inRange = Number.isInteger(answerIndex) && answerIndex >= 0 && answerIndex < choices.length;
  return {
    choices: order.map((i) => choices[i]),
    answerIndex: inRange ? order.indexOf(answerIndex) : -1,
  };
}
