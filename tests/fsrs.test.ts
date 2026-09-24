import { describe, expect, it } from "vitest";
import {
  createScheduler,
  DEFAULT_MAXIMUM_INTERVAL_DAYS,
  emptyStateRow,
  fsrsCardToRow,
  gradeState,
  intervalLabel,
  previewSchedule,
  rowToFsrsCard,
  State,
} from "@/lib/fsrs";
import type { CardStateRow } from "@/lib/fsrs";
import { formatInterval } from "@/lib/session";

const now = new Date("2026-09-17T12:00:00Z");
const RETENTION = 0.9;
const sched = createScheduler({ desiredRetention: RETENTION });

describe("fsrs wrapper", () => {
  it("empty card graded Good enters Learning", () => {
    const row = emptyStateRow(1, now);
    expect(row.state).toBe(State.New);
    const { nextRow, log } = gradeState(sched, row, 3, now);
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
    const afterAgain = gradeState(sched, fresh, 1, now).nextRow;
    expect(afterAgain.lapses).toBe(0);
    expect(afterAgain.state).toBe(State.Learning);

    const reviewRow: CardStateRow = {
      ...gradeState(sched, fresh, 4, now).nextRow,
    };
    expect(reviewRow.state).toBe(State.Review);
    const later = new Date(reviewRow.due.getTime() + 86_400_000);
    const lapsed = gradeState(sched, reviewRow, 1, later).nextRow;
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
    const preview = previewSchedule(sched, emptyStateRow(3, now), now);
    expect(preview[1].due.getTime()).toBeLessThan(preview[2].due.getTime());
    expect(preview[2].due.getTime()).toBeLessThan(preview[3].due.getTime());
    expect(preview[3].due.getTime()).toBeLessThan(preview[4].due.getTime());
    for (const r of [1, 2, 3, 4] as const) expect(preview[r].intervalLabel).toMatch(/^(<1m|\d+(m|h|d|mo|y))$/);
  });

  it("preview matches what grading schedules (no fuzz)", () => {
    const row = emptyStateRow(4, now);
    const preview = previewSchedule(sched, row, now);
    for (const r of [1, 2, 3, 4] as const) {
      expect(gradeState(sched, row, r, now).nextRow.due.getTime()).toBe(preview[r].due.getTime());
    }
  });

  it("formats interval labels", () => {
    const t = (ms: number) => intervalLabel(now, new Date(now.getTime() + ms));
    expect(t(20_000)).toBe("<1m");
    expect(t(60_000)).toBe("1m");
    expect(t(5 * 60_000)).toBe("5m");
    expect(t(15 * 60_000)).toBe("15m");
    expect(t(3 * 3_600_000)).toBe("3h");
    expect(t(86_400_000)).toBe("1d");
    expect(t(3 * 86_400_000)).toBe("3d");
    expect(t(60 * 86_400_000)).toBe("2mo");
    expect(t(400 * 86_400_000)).toBe("1y");
  });

  it("intervalLabel is formatInterval over the span (one implementation)", () => {
    for (const ms of [0, 30_000, 60_000, 9 * 60_000, 59 * 60_000, 3_600_000, 86_400_000, 45 * 86_400_000, 800 * 86_400_000]) {
      expect(intervalLabel(now, new Date(now.getTime() + ms))).toBe(formatInterval(ms));
    }
  });

  it("preview labels show exact minutes under an hour", () => {
    const preview = previewSchedule(sched, emptyStateRow(5, now), now);
    expect(preview[1].intervalLabel).toMatch(/^\d+m$/);
    expect(preview[1].intervalLabel).not.toBe(preview[2].intervalLabel);
    expect(preview[3].intervalLabel).toBe("10m");
  });

  it("formats interval labels at the unit boundaries", () => {
    const t = (ms: number) => intervalLabel(now, new Date(now.getTime() + ms));
    expect(t(10 * 60_000)).toBe("10m");
    expect(t(59 * 60_000)).toBe("59m");
    expect(t(60 * 60_000)).toBe("1h");
    expect(t(23 * 3_600_000)).toBe("23h");
    expect(t(24 * 3_600_000)).toBe("1d");
    expect(t(29 * 86_400_000)).toBe("29d");
    expect(t(30 * 86_400_000)).toBe("1mo");
  });
});

const DAY = 86_400_000;

/** A card that has been through New -> Learning (Good) at `now`. */
const learningRow = (scheduler = createScheduler({ desiredRetention: RETENTION })) =>
  gradeState(scheduler, emptyStateRow(10, now), 3, now).nextRow;

/** A mature-ish Review card last reviewed 10 days before `at`. */
const reviewRow = (at: Date): CardStateRow => ({
  cardId: 11,
  due: at,
  stability: 10,
  difficulty: 5,
  elapsedDays: 0,
  scheduledDays: 10,
  reps: 5,
  lapses: 0,
  state: State.Review,
  lastReview: new Date(at.getTime() - 10 * DAY),
});

describe("scheduler instance API", () => {
  it("a reused scheduler gives the same results as a fresh one per call", () => {
    const scheduler = createScheduler({ desiredRetention: RETENTION });
    for (const row of [emptyStateRow(1, now), learningRow(scheduler), reviewRow(now)]) {
      const viaReused = previewSchedule(scheduler, row, now);
      const viaFresh = previewSchedule(createScheduler({ desiredRetention: RETENTION }), row, now);
      for (const r of [1, 2, 3, 4] as const) {
        expect(viaReused[r].due.getTime()).toBe(viaFresh[r].due.getTime());
        expect(gradeState(scheduler, row, r, now)).toEqual(
          gradeState(createScheduler({ desiredRetention: RETENTION }), row, r, now),
        );
      }
    }
  });

  it("accepts a Settings-shaped object", () => {
    const s = { newCardsPerDay: 20, desiredRetention: 0.9, maximumIntervalDays: 30, timezone: "UTC" };
    const outcome = gradeState(createScheduler(s), reviewRow(now), 4, now);
    expect(outcome.nextRow.scheduledDays).toBeLessThanOrEqual(32);
    expect(createScheduler(s).parameters.maximum_interval).toBe(30);
  });
});

describe("fsrs state transitions", () => {
  const scheduler = createScheduler({ desiredRetention: RETENTION });

  it("log.state is the pre-review state for Learning cards", () => {
    const row = learningRow(scheduler);
    expect(row.state).toBe(State.Learning);
    const later = new Date(now.getTime() + 10 * 60_000);
    for (const r of [1, 2, 3, 4] as const) {
      expect(gradeState(scheduler, row, r, later).log.state).toBe(State.Learning);
    }
  });

  it("log.state is the pre-review state for Review cards", () => {
    const row = reviewRow(now);
    for (const r of [1, 2, 3, 4] as const) {
      expect(gradeState(scheduler, row, r, now).log.state).toBe(State.Review);
    }
  });

  it("Learning + Again stays in Learning", () => {
    const later = new Date(now.getTime() + 10 * 60_000);
    const { nextRow } = gradeState(scheduler, learningRow(scheduler), 1, later);
    expect(nextRow.state).toBe(State.Learning);
    expect(nextRow.lapses).toBe(0);
    expect(nextRow.due.getTime() - later.getTime()).toBeLessThan(60 * 60_000);
  });

  it("Relearning + Good graduates back to Review", () => {
    const lapsed = gradeState(scheduler, reviewRow(now), 1, now).nextRow;
    expect(lapsed.state).toBe(State.Relearning);
    const later = new Date(lapsed.due.getTime());
    const { nextRow, log } = gradeState(scheduler, lapsed, 3, later);
    expect(log.state).toBe(State.Relearning);
    expect(nextRow.state).toBe(State.Review);
    expect(nextRow.lapses).toBe(1);
  });

  it("a Review row with lastReview = null schedules with elapsed_days 0", () => {
    const row: CardStateRow = { ...reviewRow(now), lastReview: null };
    for (const r of [1, 2, 3, 4] as const) {
      const { nextRow, log } = gradeState(scheduler, row, r, now);
      expect(log.elapsedDays).toBe(0);
      expect(Number.isFinite(nextRow.stability)).toBe(true);
      expect(nextRow.due.getTime()).toBeGreaterThan(now.getTime());
    }
    expect(() => previewSchedule(scheduler, row, now)).not.toThrow();
  });
});

describe("scheduler parameters reach the schedule", () => {
  it("lower desired retention gives longer Review intervals", () => {
    const row = reviewRow(now);
    const low = gradeState(createScheduler({ desiredRetention: 0.7 }), row, 3, now).nextRow.scheduledDays;
    const mid = gradeState(createScheduler({ desiredRetention: 0.9 }), row, 3, now).nextRow.scheduledDays;
    const high = gradeState(createScheduler({ desiredRetention: 0.97 }), row, 3, now).nextRow.scheduledDays;
    expect(low).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(high);
  });

  // ts-fsrs 4.7.1 clamps each interval to maximum_interval, then enforces Hard < Good < Easy
  // by +1 day steps, so at the cap Hard = max, Good = max + 1, Easy = max + 2.
  const strong: CardStateRow = { ...reviewRow(now), stability: 5000, lastReview: new Date(now.getTime() - 3000 * DAY) };

  it("maximumIntervalDays clamps the schedule", () => {
    const capped = createScheduler({ desiredRetention: RETENTION, maximumIntervalDays: 60 });
    const days = ([2, 3, 4] as const).map((r) => gradeState(capped, strong, r, now).nextRow.scheduledDays);
    expect(days).toEqual([60, 61, 62]);
    const preview = previewSchedule(capped, strong, now);
    expect((preview[4].due.getTime() - now.getTime()) / DAY).toBe(62);

    const uncapped = gradeState(createScheduler({ desiredRetention: RETENTION, maximumIntervalDays: 36500 }), strong, 2, now);
    expect(uncapped.nextRow.scheduledDays).toBeGreaterThan(1000);
  });

  it("defaults the maximum interval to 365 days", () => {
    expect(DEFAULT_MAXIMUM_INTERVAL_DAYS).toBe(365);
    expect(createScheduler({ desiredRetention: RETENTION }).parameters.maximum_interval).toBe(365);
    expect(gradeState(sched, strong, 2, now).nextRow.scheduledDays).toBe(365);
  });
});
