import { describe, expect, it } from "vitest";
import { applyActivity, daysBetween, effectiveStreak, isoWeekKey, type StreakStats } from "@/lib/streak";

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

  it("updates longestStreak when the freeze is used", () => {
    const near = { ...base, currentStreak: 8, longestStreak: 8 };
    const next = applyActivity(near, "2026-09-18");
    expect(next.currentStreak).toBe(9);
    expect(next.longestStreak).toBe(9);
  });

  // Reviews O6 / F5: a time-zone change can make "today" earlier than the last activity.
  it("ignores a negative gap (time-zone change westwards)", () => {
    const ahead: StreakStats = { currentStreak: 40, longestStreak: 40, lastActivityDate: "2026-09-24", freezeWeek: null };
    expect(applyActivity(ahead, "2026-09-23")).toEqual(ahead);
    expect(applyActivity(ahead, "2026-09-01")).toEqual(ahead);
  });
});

// Review F5: the freeze excuses the missed day (today - 1), so it is charged to that day's ISO week.
describe("applyActivity freeze week is the missed day's week", () => {
  const walk = (start: StreakStats, days: string[]) => days.reduce(applyActivity, start);

  it("charges a missed Sunday to the week that ends on it", () => {
    // Active Sat 2026-09-19 (W38), miss Sun 09-20 (W38), back Mon 09-21 (W39).
    const s = applyActivity({ ...base, lastActivityDate: "2026-09-19" }, "2026-09-21");
    expect(s.currentStreak).toBe(6);
    expect(s.freezeWeek).toBe("2026-W38");
  });

  it("allows a second freeze when the second missed day is in the next week", () => {
    // Miss Sun 09-13 (W37), then miss Wed 09-16 (W38): both forgiven.
    const start: StreakStats = { currentStreak: 5, longestStreak: 5, lastActivityDate: "2026-09-12", freezeWeek: null };
    const s = walk(start, ["2026-09-14", "2026-09-15", "2026-09-17"]);
    expect(s.currentStreak).toBe(8);
    expect(s.freezeWeek).toBe("2026-W38");
  });

  it("resets on a second missed day in the same week", () => {
    // Miss Tue 09-15 and Thu 09-17, both W38.
    const start: StreakStats = { currentStreak: 5, longestStreak: 5, lastActivityDate: "2026-09-14", freezeWeek: null };
    const s = walk(start, ["2026-09-16", "2026-09-18"]);
    expect(s.currentStreak).toBe(1);
    expect(s.longestStreak).toBe(6);
  });

  it("allows freezes in consecutive weeks", () => {
    // Miss Sat 09-19 (W38) and Sat 09-26 (W39).
    const start: StreakStats = { currentStreak: 1, longestStreak: 1, lastActivityDate: "2026-09-18", freezeWeek: null };
    const s = walk(start, ["2026-09-20", "2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25", "2026-09-27"]);
    expect(s.currentStreak).toBe(8);
    expect(s.freezeWeek).toBe("2026-W39");
  });

  it("crosses ISO week 53 into week 01", () => {
    // Miss Mon 2026-12-28 (2026-W53).
    const start: StreakStats = { currentStreak: 3, longestStreak: 3, lastActivityDate: "2026-12-27", freezeWeek: null };
    const afterW53 = applyActivity(start, "2026-12-29");
    expect(afterW53).toMatchObject({ currentStreak: 4, freezeWeek: "2026-W53" });

    // Fri 2027-01-01 is still 2026-W53: the freeze is spent, so missing it resets.
    const missNewYear = walk(afterW53, ["2026-12-30", "2026-12-31", "2027-01-02"]);
    expect(missNewYear.currentStreak).toBe(1);

    // Mon 2027-01-04 is 2027-W01: a fresh freeze.
    const missW01 = walk(afterW53, ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-05"]);
    expect(missW01).toMatchObject({ currentStreak: 10, freezeWeek: "2027-W01" });
  });
});

describe("isoWeekKey edge cases", () => {
  it("handles 53-week years", () => {
    expect(isoWeekKey("2020-12-31")).toBe("2020-W53");
    expect(isoWeekKey("2021-01-03")).toBe("2020-W53");
    expect(isoWeekKey("2021-01-04")).toBe("2021-W01");
    expect(isoWeekKey("2026-12-28")).toBe("2026-W53");
    expect(isoWeekKey("2027-01-03")).toBe("2026-W53");
    expect(isoWeekKey("2027-01-04")).toBe("2027-W01");
  });
});

// Reviews O5 / F4: the dashboard must not show a streak that is already broken.
describe("effectiveStreak", () => {
  const today = "2026-09-17"; // Thursday, W38; yesterday is W38 too
  const at = (lastActivityDate: string | null, freezeWeek: string | null = null): StreakStats => ({
    currentStreak: 5,
    longestStreak: 8,
    lastActivityDate,
    freezeWeek,
  });

  it("is 0 with no activity", () => {
    expect(effectiveStreak({ ...at(null), currentStreak: 0 }, today)).toBe(0);
  });

  it("keeps the streak when active today or yesterday", () => {
    expect(effectiveStreak(at("2026-09-17"), today)).toBe(5);
    expect(effectiveStreak(at("2026-09-16"), today)).toBe(5);
  });

  it("keeps the streak after one missed day while the freeze for that week is available", () => {
    expect(effectiveStreak(at("2026-09-15"), today)).toBe(5);
    expect(effectiveStreak(at("2026-09-15", "2026-W37"), today)).toBe(5);
  });

  it("is 0 after one missed day when that week's freeze is spent", () => {
    expect(effectiveStreak(at("2026-09-15", "2026-W38"), today)).toBe(0);
  });

  it("is 0 after two or more missed days", () => {
    expect(effectiveStreak(at("2026-09-14"), today)).toBe(0);
    expect(effectiveStreak(at("2026-09-07"), today)).toBe(0);
  });

  it("keeps the streak on a negative gap", () => {
    expect(effectiveStreak(at("2026-09-18"), today)).toBe(5);
  });

  it("agrees with applyActivity about whether the streak survives", () => {
    for (const last of ["2026-09-10", "2026-09-14", "2026-09-15", "2026-09-16"]) {
      for (const freezeWeek of [null, "2026-W37", "2026-W38"]) {
        const stats = at(last, freezeWeek);
        const survives = applyActivity(stats, today).currentStreak > 1;
        expect(effectiveStreak(stats, today) > 0, `${last} ${freezeWeek}`).toBe(survives);
      }
    }
  });
});
