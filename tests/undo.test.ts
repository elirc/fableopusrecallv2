import { describe, expect, it } from "vitest";
import { createScheduler, emptyStateRow, gradeState, rollbackState, State } from "@/lib/fsrs";
import type { CardStateRow } from "@/lib/fsrs";
import { queueAfterUndo } from "@/lib/session";

const SCHED = createScheduler({ desiredRetention: 0.9 });

const now = new Date("2026-09-17T12:00:00Z");

function reviewCard(cardId: number): CardStateRow {
  const row = gradeState(SCHED, emptyStateRow(cardId, now), 4, now).nextRow;
  expect(row.state).toBe(State.Review);
  return row;
}

describe("rollbackState", () => {
  it("restores a New card exactly, for every rating", () => {
    const row = emptyStateRow(1, now);
    for (const rating of [1, 2, 3, 4] as const) {
      const { nextRow, log } = gradeState(SCHED, row, rating, now);
      expect(rollbackState(nextRow, log)).toEqual(row);
    }
  });

  it("restores a Review card's memory state; due becomes the review time", () => {
    const row = reviewCard(2);
    const later = new Date(row.due.getTime() + 2 * 86_400_000);
    for (const rating of [2, 3, 4] as const) {
      const { nextRow, log } = gradeState(SCHED, row, rating, later);
      expect(rollbackState(nextRow, log)).toEqual({ ...row, due: later });
    }
  });

  it("undoes the lapse counted by Again on a Review card", () => {
    const row = reviewCard(3);
    const later = new Date(row.due.getTime() + 86_400_000);
    const { nextRow, log } = gradeState(SCHED, row, 1, later);
    expect(nextRow.lapses).toBe(row.lapses + 1);
    const restored = rollbackState(nextRow, log);
    expect(restored.lapses).toBe(row.lapses);
    expect(restored.state).toBe(State.Review);
    expect(restored.reps).toBe(row.reps);
  });

  it("works from a log read back from storage (dates as strings)", () => {
    const row = emptyStateRow(4, now);
    const { nextRow, log } = gradeState(SCHED, row, 3, now);
    const persisted = JSON.parse(JSON.stringify(log)) as typeof log;
    expect(rollbackState(nextRow, persisted)).toEqual(row);
  });
});

describe("queueAfterUndo", () => {
  type Item = { id: number; tag: string };
  const idOf = (i: Item) => i.id;

  it("puts the undone card at the front", () => {
    const q = [{ id: 2, tag: "b" }, { id: 3, tag: "c" }];
    expect(queueAfterUndo(q, { id: 1, tag: "a" }, idOf)).toEqual([{ id: 1, tag: "a" }, ...q]);
  });

  it("drops the re-queued copy of the undone card", () => {
    const q = [{ id: 2, tag: "b" }, { id: 3, tag: "c" }, { id: 1, tag: "a-learning" }];
    expect(queueAfterUndo(q, { id: 1, tag: "a" }, idOf)).toEqual([{ id: 1, tag: "a" }, { id: 2, tag: "b" }, { id: 3, tag: "c" }]);
  });
});
