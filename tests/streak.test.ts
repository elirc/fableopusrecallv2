import { describe, expect, it } from "vitest";
import { applyActivity, daysBetween, isoWeekKey, type StreakStats } from "@/lib/streak";

const base: StreakStats = { currentStreak: 5, longestStreak: 8, lastActivityDate: "2026-09-16", freezeWeek: null };

describe("isoWeekKey / daysBetween", () => {
  it("computes ISO week keys", () => {
    expect(isoWeekKey("2026-09-17")).toBe("2026-W38");
    expect(isoWeekKey("2026-01-01")).toBe("2026-W01");
    expect(isoWeekKey("2027-01-01")).toBe("2026-W53");
    expect(isoWeekKey("2024-12-30")).toBe("2025-W01");
  });

  it("counts whole days", () => {
    expect(daysBetween("2026-09-16", "2026-09-17")).toBe(1);
    expect(daysBetween("2026-02-28", "2026-03-01")).toBe(1);
    expect(daysBetween("2026-09-17", "2026-09-17")).toBe(0);
  });
});

describe("applyActivity", () => {
  it("is a no-op on the same day", () => {
    expect(applyActivity(base, "2026-09-16")).toEqual(base);
  });

  it("increments on a consecutive day", () => {
    const next = applyActivity(base, "2026-09-17");
    expect(next.currentStreak).toBe(6);
    expect(next.lastActivityDate).toBe("2026-09-17");
    expect(next.freezeWeek).toBeNull();
  });

  it("uses the weekly freeze for a single missed day", () => {
    const next = applyActivity(base, "2026-09-18");
    expect(next.currentStreak).toBe(6);
    expect(next.freezeWeek).toBe("2026-W38");
  });

  it("resets when the freeze was already used this week", () => {
    const used = { ...base, freezeWeek: "2026-W38" };
    expect(applyActivity(used, "2026-09-18").currentStreak).toBe(1);
  });

  it("resets on a gap of two or more missed days", () => {
    expect(applyActivity(base, "2026-09-19").currentStreak).toBe(1);
    expect(applyActivity(base, "2026-10-01").currentStreak).toBe(1);
  });

  it("freeze becomes available again in a new ISO week", () => {
    const usedLastWeek = { ...base, freezeWeek: "2026-W37" };
    const next = applyActivity(usedLastWeek, "2026-09-18");
    expect(next.currentStreak).toBe(6);
    expect(next.freezeWeek).toBe("2026-W38");
  });

  it("starts at 1 with no prior activity", () => {
    const fresh: StreakStats = { currentStreak: 0, longestStreak: 0, lastActivityDate: null, freezeWeek: null };
    expect(applyActivity(fresh, "2026-09-17")).toEqual({
      currentStreak: 1,
      longestStreak: 1,
      lastActivityDate: "2026-09-17",
      freezeWeek: null,
    });
  });

  it("updates longestStreak", () => {
    const near = { ...base, currentStreak: 8, longestStreak: 8 };
    expect(applyActivity(near, "2026-09-17").longestStreak).toBe(9);
    expect(applyActivity(base, "2026-09-17").longestStreak).toBe(8);
  });
});
