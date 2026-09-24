import { describe, expect, it } from "vitest";
import { createScheduler, emptyStateRow, gradeState, previewSchedule } from "@/lib/fsrs";
import {
  buildQueue,
  emptyReason,
  formatCountdown,
  formatInterval,
  inScope,
  insertByDue,
  previewLabels,
  REQUEUE_HORIZON_MS,
  shouldRequeue,
  waitForFront,
  type Placement,
} from "@/lib/session";

const SCHED = createScheduler({ desiredRetention: 0.9 });

const due = ["d1", "d2", "d3"];
const fresh = ["n1", "n2", "n3", "n4", "n5"];

describe("buildQueue", () => {
  it("puts due cards before new cards", () => {
    expect(buildQueue({ due, fresh, cap: 10, introducedToday: 0 })).toEqual([...due, ...fresh]);
  });

  it("enforces the new-card cap", () => {
    expect(buildQueue({ due, fresh, cap: 2, introducedToday: 0 })).toEqual([...due, "n1", "n2"]);
  });

  it("subtracts cards already introduced today", () => {
    expect(buildQueue({ due, fresh, cap: 4, introducedToday: 3 })).toEqual([...due, "n1"]);
    expect(buildQueue({ due, fresh, cap: 4, introducedToday: 9 })).toEqual(due);
  });

  it("cap 0 yields no new cards", () => {
    expect(buildQueue({ due, fresh, cap: 0, introducedToday: 0 })).toEqual(due);
  });

  it("never caps due cards", () => {
    const many = Array.from({ length: 50 }, (_, i) => `d${i}`);
    expect(buildQueue({ due: many, fresh, cap: 1, introducedToday: 0 })).toHaveLength(51);
  });
});

type Item = Placement & { id: string };
const item = (id: string, trackSlug: string, lessonSlug: string): Item => ({ id, trackSlug, lessonSlug });
const placeOf = (i: Item) => i;
const ids = (items: Item[]) => items.map((i) => i.id);

const scopedDue = [item("d-js-1", "js", "closures"), item("d-sql-1", "sql", "joins"), item("d-js-2", "js", "async")];
const scopedFresh = [
  item("n-sql-1", "sql", "joins"),
  item("n-js-1", "js", "closures"),
  item("n-js-2", "js", "async"),
  item("n-js-3", "js", "closures"),
  item("n-go-1", "go", "closures"),
];

describe("buildQueue with scope", () => {
  it("no scope or an empty scope keeps everything", () => {
    const all = [...ids(scopedDue), ...ids(scopedFresh)];
    expect(ids(buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 10, introducedToday: 0 }))).toEqual(all);
    expect(ids(buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 10, introducedToday: 0, scope: {}, placeOf }))).toEqual(all);
  });

  it("track scope keeps only that track's due and new cards", () => {
    const q = buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 10, introducedToday: 0, scope: { track: "js" }, placeOf });
    expect(ids(q)).toEqual(["d-js-1", "d-js-2", "n-js-1", "n-js-2", "n-js-3"]);
  });

  it("lesson scope matches the slug in any track unless the track is also given", () => {
    const anyTrack = buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 10, introducedToday: 0, scope: { lesson: "closures" }, placeOf });
    expect(ids(anyTrack)).toEqual(["d-js-1", "n-js-1", "n-js-3", "n-go-1"]);
    const inJs = buildQueue({
      due: scopedDue,
      fresh: scopedFresh,
      cap: 10,
      introducedToday: 0,
      scope: { track: "js", lesson: "closures" },
      placeOf,
    });
    expect(ids(inJs)).toEqual(["d-js-1", "n-js-1", "n-js-3"]);
  });

  it("the new-card cap stays global: cards introduced elsewhere today use up the allowance", () => {
    const q = buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 3, introducedToday: 2, scope: { track: "js" }, placeOf });
    expect(ids(q)).toEqual(["d-js-1", "d-js-2", "n-js-1"]);
  });

  it("the cap applies after filtering, so out-of-scope new cards do not consume it", () => {
    const q = buildQueue({ due: [], fresh: scopedFresh, cap: 2, introducedToday: 0, scope: { track: "js" }, placeOf });
    expect(ids(q)).toEqual(["n-js-1", "n-js-2"]);
  });

  it("an unmatched scope yields an empty queue", () => {
    expect(buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 10, introducedToday: 0, scope: { track: "rust" }, placeOf })).toEqual([]);
  });

  it("inScope checks track and lesson independently", () => {
    const p = { trackSlug: "js", lessonSlug: "async" };
    expect(inScope(p, {})).toBe(true);
    expect(inScope(p, { track: "js" })).toBe(true);
    expect(inScope(p, { lesson: "async" })).toBe(true);
    expect(inScope(p, { track: "js", lesson: "closures" })).toBe(false);
    expect(inScope(p, { track: "sql", lesson: "async" })).toBe(false);
  });
});

const MIN = 60_000;

describe("formatInterval", () => {
  it("is exact to the minute under an hour", () => {
    expect(formatInterval(0)).toBe("<1m");
    expect(formatInterval(20_000)).toBe("<1m");
    expect(formatInterval(1 * MIN)).toBe("1m");
    expect(formatInterval(5 * MIN)).toBe("5m");
    expect(formatInterval(9 * MIN + 20_000)).toBe("9m");
    expect(formatInterval(10 * MIN)).toBe("10m");
    expect(formatInterval(59 * MIN)).toBe("59m");
  });

  it("keeps hours, days, months and years above that", () => {
    expect(formatInterval(60 * MIN)).toBe("1h");
    expect(formatInterval(23 * 60 * MIN)).toBe("23h");
    expect(formatInterval(24 * 60 * MIN)).toBe("1d");
    expect(formatInterval(16 * 24 * 60 * MIN)).toBe("16d");
    expect(formatInterval(90 * 24 * 60 * MIN)).toBe("3mo");
    expect(formatInterval(730 * 24 * 60 * MIN)).toBe("2y");
  });

  it("never goes negative", () => {
    expect(formatInterval(-5 * MIN)).toBe("<1m");
  });
});

describe("formatCountdown", () => {
  it("shows seconds under a minute, then minutes rounded up", () => {
    expect(formatCountdown(0)).toBe("0s");
    expect(formatCountdown(12_300)).toBe("13s");
    expect(formatCountdown(60_000)).toBe("1m");
    expect(formatCountdown(61_000)).toBe("2m");
  });
});

describe("previewLabels", () => {
  it("tells Again and Hard apart on a new card", () => {
    const now = new Date("2026-09-23T12:00:00Z");
    const labels = previewLabels(previewSchedule(SCHED, emptyStateRow(1, now), now), now);
    expect(labels[1]).not.toBe(labels[2]);
    expect(labels[1]).toMatch(/^\d+m$/);
    expect(labels[3]).toBe("10m");
  });
});

describe("shouldRequeue", () => {
  const now = Date.parse("2026-09-23T12:00:00Z");

  it("re-queues within the 20-minute horizon only", () => {
    expect(shouldRequeue(now + MIN, now)).toBe(true);
    expect(shouldRequeue(now + REQUEUE_HORIZON_MS, now)).toBe(true);
    expect(shouldRequeue(now + REQUEUE_HORIZON_MS + 1, now)).toBe(false);
    expect(shouldRequeue(now - MIN, now)).toBe(true);
  });

  it("matches FSRS learning steps: new card Again/Hard/Good come back, Easy does not", () => {
    const at = new Date(now);
    const row = emptyStateRow(1, at);
    for (const rating of [1, 2, 3] as const) {
      expect(shouldRequeue(gradeState(SCHED, row, rating, at).nextRow.due.getTime(), now)).toBe(true);
    }
    expect(shouldRequeue(gradeState(SCHED, row, 4, at).nextRow.due.getTime(), now)).toBe(false);
  });
});

type Q = { id: string; due: number };
const q = (id: string, due: number): Q => ({ id, due });
const dueOf = (x: Q) => x.due;
const qids = (xs: Q[]) => xs.map((x) => x.id);

describe("insertByDue", () => {
  const already = [q("a", 0), q("b", 0), q("c", 0), q("d", 0), q("e", 0)];

  it("puts a learning card after cards that are already due", () => {
    expect(qids(insertByDue(already, q("L", 10), dueOf))).toEqual(["a", "b", "c", "d", "e", "L"]);
  });

  it("orders re-queued learning cards by due time", () => {
    const withLearning = [...already, q("L5", 5 * MIN), q("L10", 10 * MIN)];
    expect(qids(insertByDue(withLearning, q("L7", 7 * MIN), dueOf))).toEqual(["a", "b", "c", "d", "e", "L5", "L7", "L10"]);
    expect(qids(insertByDue(withLearning, q("L1", MIN), dueOf))).toEqual(["a", "b", "c", "d", "e", "L1", "L5", "L10"]);
  });

  it("never lands before index 3, even when it is due earlier than everything", () => {
    const later = [q("x", 50), q("y", 60), q("z", 70), q("w", 80)];
    expect(qids(insertByDue(later, q("L", 1), dueOf))).toEqual(["x", "y", "z", "L", "w"]);
  });

  it("appends when fewer cards remain than the minimum gap", () => {
    expect(qids(insertByDue([q("a", 0)], q("L", 1), dueOf))).toEqual(["a", "L"]);
    expect(qids(insertByDue([], q("L", 1), dueOf))).toEqual(["L"]);
  });

  it("does not mutate the input", () => {
    const input = [...already];
    insertByDue(input, q("L", 1), dueOf);
    expect(input).toEqual(already);
  });
});

describe("waitForFront", () => {
  const now = 1_000_000;
  it("never waits for server-loaded cards or an empty queue", () => {
    expect(waitForFront(undefined, now)).toBe(0);
    expect(waitForFront({ dueMs: now + MIN, requeued: false }, now)).toBe(0);
  });
  it("waits until a re-queued card is due", () => {
    expect(waitForFront({ dueMs: now + MIN, requeued: true }, now)).toBe(MIN);
    expect(waitForFront({ dueMs: now - 1, requeued: true }, now)).toBe(0);
  });
});

describe("emptyReason", () => {
  it("cap 0 wins over everything", () => {
    expect(emptyReason({ cap: 0, newAllowance: 0, newRemainingInDeck: 40 })).toBe("cap-zero");
    expect(emptyReason({ cap: 0, newAllowance: 0, newRemainingInDeck: 0 })).toBe("cap-zero");
  });
  it("an exhausted deck is reported even when the allowance is also used up", () => {
    expect(emptyReason({ cap: 20, newAllowance: 5, newRemainingInDeck: 0 })).toBe("deck-exhausted");
    expect(emptyReason({ cap: 20, newAllowance: 0, newRemainingInDeck: 0 })).toBe("deck-exhausted");
  });
  it("allowance exhausted while new cards remain", () => {
    expect(emptyReason({ cap: 20, newAllowance: 0, newRemainingInDeck: 12 })).toBe("allowance-exhausted");
  });
  it("none when new cards could still be shown", () => {
    expect(emptyReason({ cap: 20, newAllowance: 3, newRemainingInDeck: 12 })).toBe("none");
  });
});
