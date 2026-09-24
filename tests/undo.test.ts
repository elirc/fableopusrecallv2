import { describe, expect, it } from "vitest";
import { emptyStateRow, gradeState, rollbackState, State } from "@/lib/fsrs";
import type { CardStateRow } from "@/lib/fsrs";

const now = new Date("2026-09-17T12:00:00Z");
const RETENTION = 0.9;

function reviewCard(cardId: number): CardStateRow {
  const row = gradeState(emptyStateRow(cardId, now), 4, now, RETENTION).nextRow;
  expect(row.state).toBe(State.Review);
  return row;
}

describe("rollbackState", () => {
  it("restores a New card exactly, for every rating", () => {
    const row = emptyStateRow(1, now);
    for (const rating of [1, 2, 3, 4] as const) {
      const { nextRow, log } = gradeState(row, rating, now, RETENTION);
      expect(rollbackState(nextRow, log)).toEqual(row);
    }
  });

  it("restores a Review card's memory state; due becomes the review time", () => {
    const row = reviewCard(2);
    const later = new Date(row.due.getTime() + 2 * 86_400_000);
    for (const rating of [2, 3, 4] as const) {
      const { nextRow, log } = gradeState(row, rating, later, RETENTION);
      expect(rollbackState(nextRow, log)).toEqual({ ...row, due: later });
    }
  });

  it("undoes the lapse counted by Again on a Review card", () => {
    const row = reviewCard(3);
    const later = new Date(row.due.getTime() + 86_400_000);
    const { nextRow, log } = gradeState(row, 1, later, RETENTION);
    expect(nextRow.lapses).toBe(row.lapses + 1);
    const restored = rollbackState(nextRow, log);
    expect(restored.lapses).toBe(row.lapses);
    expect(restored.state).toBe(State.Review);
    expect(restored.reps).toBe(row.reps);
  });

  it("works from a log read back from storage (dates as strings)", () => {
    const row = emptyStateRow(4, now);
    const { nextRow, log } = gradeState(row, 3, now, RETENTION);
    const persisted = JSON.parse(JSON.stringify(log)) as typeof log;
    expect(rollbackState(nextRow, persisted)).toEqual(row);
  });
});
