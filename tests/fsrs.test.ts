import { describe, expect, it } from "vitest";
import { emptyStateRow, fsrsCardToRow, gradeState, intervalLabel, previewSchedule, rowToFsrsCard, State } from "@/lib/fsrs";
import type { CardStateRow } from "@/lib/fsrs";

const now = new Date("2026-09-17T12:00:00Z");
const RETENTION = 0.9;

describe("fsrs wrapper", () => {
  it("empty card graded Good enters Learning", () => {
    const row = emptyStateRow(1, now);
    expect(row.state).toBe(State.New);
    const { nextRow, log } = gradeState(row, 3, now, RETENTION);
    expect(nextRow.state).toBe(State.Learning);
    expect(nextRow.reps).toBe(1);
    expect(nextRow.lapses).toBe(0);
    expect(nextRow.lastReview?.getTime()).toBe(now.getTime());
    expect(log.rating).toBe(3);
    expect(log.state).toBe(State.New);
    expect(log.cardId).toBe(1);
    expect(log.review.getTime()).toBe(now.getTime());
  });

  it("Again increments lapses only after Review", () => {
    const fresh = emptyStateRow(2, now);
    const afterAgain = gradeState(fresh, 1, now, RETENTION).nextRow;
    expect(afterAgain.lapses).toBe(0);
    expect(afterAgain.state).toBe(State.Learning);

    const reviewRow: CardStateRow = {
      ...gradeState(fresh, 4, now, RETENTION).nextRow,
    };
    expect(reviewRow.state).toBe(State.Review);
    const later = new Date(reviewRow.due.getTime() + 86_400_000);
    const lapsed = gradeState(reviewRow, 1, later, RETENTION).nextRow;
    expect(lapsed.lapses).toBe(1);
    expect(lapsed.state).toBe(State.Relearning);
  });

  it("round-trips a DB row through the ts-fsrs Card shape", () => {
    const row: CardStateRow = {
      cardId: 42,
      due: new Date("2026-10-01T00:00:00Z"),
      stability: 12.5,
      difficulty: 6.25,
      elapsedDays: 3,
      scheduledDays: 10,
      reps: 7,
      lapses: 2,
      state: State.Review,
      lastReview: new Date("2026-09-20T00:00:00Z"),
    };
    expect(fsrsCardToRow(rowToFsrsCard(row), 42)).toEqual(row);

    const noReview: CardStateRow = { ...row, lastReview: null };
    const card = rowToFsrsCard(noReview);
    expect(card.last_review).toBeUndefined();
    expect(fsrsCardToRow(card, 42)).toEqual(noReview);
  });

  it("preview due ordering is Again < Hard < Good < Easy", () => {
    const preview = previewSchedule(emptyStateRow(3, now), now, RETENTION);
    expect(preview[1].due.getTime()).toBeLessThan(preview[2].due.getTime());
    expect(preview[2].due.getTime()).toBeLessThan(preview[3].due.getTime());
    expect(preview[3].due.getTime()).toBeLessThan(preview[4].due.getTime());
    for (const r of [1, 2, 3, 4] as const) expect(preview[r].intervalLabel).toMatch(/^(<10m|\d+(m|h|d|mo|y))$/);
  });

  it("preview matches what grading schedules (no fuzz)", () => {
    const row = emptyStateRow(4, now);
    const preview = previewSchedule(row, now, RETENTION);
    for (const r of [1, 2, 3, 4] as const) {
      expect(gradeState(row, r, now, RETENTION).nextRow.due.getTime()).toBe(preview[r].due.getTime());
    }
  });

  it("formats interval labels", () => {
    const t = (ms: number) => intervalLabel(now, new Date(now.getTime() + ms));
    expect(t(60_000)).toBe("<10m");
    expect(t(15 * 60_000)).toBe("15m");
    expect(t(3 * 3_600_000)).toBe("3h");
    expect(t(86_400_000)).toBe("1d");
    expect(t(3 * 86_400_000)).toBe("3d");
    expect(t(60 * 86_400_000)).toBe("2mo");
    expect(t(400 * 86_400_000)).toBe("1y");
  });
});
