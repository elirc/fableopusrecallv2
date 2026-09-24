import { describe, expect, it } from "vitest";
import {
  averageGradeByWeekday,
  buildForecast,
  buildHeatmap,
  countByLocalDay,
  countDueByLocalDay,
  formatDuration,
  heatBucket,
  heatmapStart,
  isoWeekday,
  percent,
  startOfWeek,
  totalDurationMs,
} from "@/lib/stats";

const at = (iso: string) => new Date(iso);

describe("isoWeekday / startOfWeek", () => {
  it("numbers Monday 1 through Sunday 7", () => {
    expect(isoWeekday("2026-09-21")).toBe(1); // Monday
    expect(isoWeekday("2026-09-23")).toBe(3);
    expect(isoWeekday("2026-09-27")).toBe(7); // Sunday
  });

  it("finds the Monday on or before a day, across a month boundary", () => {
    expect(startOfWeek("2026-09-21")).toBe("2026-09-21");
    expect(startOfWeek("2026-09-27")).toBe("2026-09-21");
    expect(startOfWeek("2026-10-01")).toBe("2026-09-28");
  });
});

describe("countByLocalDay", () => {
  it("buckets by the wall-clock day in the given zone", () => {
    const points = [{ review: at("2026-09-17T23:30:00Z") }, { review: at("2026-09-18T01:00:00Z") }];
    expect(Object.fromEntries(countByLocalDay(points, "UTC"))).toEqual({ "2026-09-17": 1, "2026-09-18": 1 });
    expect(Object.fromEntries(countByLocalDay(points, "Europe/Berlin"))).toEqual({ "2026-09-18": 2 });
    expect(Object.fromEntries(countByLocalDay(points, "America/Los_Angeles"))).toEqual({ "2026-09-17": 2 });
  });

  it("handles the US spring-forward day (23-hour day)", () => {
    // 2026-03-08: LA jumps from PST (-8) to PDT (-7) at 02:00 local.
    const points = [
      { review: at("2026-03-08T07:59:00Z") }, // 23:59 PST on 03-07
      { review: at("2026-03-08T08:00:00Z") }, // 00:00 PST on 03-08
      { review: at("2026-03-09T06:59:00Z") }, // 23:59 PDT on 03-08
      { review: at("2026-03-09T07:00:00Z") }, // 00:00 PDT on 03-09
    ];
    expect(Object.fromEntries(countByLocalDay(points, "America/Los_Angeles"))).toEqual({
      "2026-03-07": 1,
      "2026-03-08": 2,
      "2026-03-09": 1,
    });
  });

  it("handles the EU fall-back day (25-hour day)", () => {
    // 2026-10-25: Berlin goes from CEST (+2) to CET (+1) at 03:00 local.
    const points = [
      { review: at("2026-10-24T21:59:00Z") }, // 23:59 CEST on 10-24
      { review: at("2026-10-24T22:00:00Z") }, // 00:00 CEST on 10-25
      { review: at("2026-10-25T00:30:00Z") }, // 02:30 CEST (first pass)
      { review: at("2026-10-25T01:30:00Z") }, // 02:30 CET (repeated hour)
      { review: at("2026-10-25T22:59:00Z") }, // 23:59 CET on 10-25
      { review: at("2026-10-25T23:00:00Z") }, // 00:00 CET on 10-26
    ];
    expect(Object.fromEntries(countByLocalDay(points, "Europe/Berlin"))).toEqual({
      "2026-10-24": 1,
      "2026-10-25": 4,
      "2026-10-26": 1,
    });
  });
});

describe("heatBucket", () => {
  it("uses 0 for empty days and quarters of the max otherwise", () => {
    expect(heatBucket(0, 10)).toBe(0);
    expect(heatBucket(5, 0)).toBe(0);
    expect(heatBucket(1, 10)).toBe(1);
    expect(heatBucket(2, 8)).toBe(1);
    expect(heatBucket(3, 8)).toBe(2);
    expect(heatBucket(6, 8)).toBe(3);
    expect(heatBucket(7, 8)).toBe(4);
    expect(heatBucket(8, 8)).toBe(4);
    expect(heatBucket(1, 1)).toBe(4);
  });
});

describe("buildHeatmap", () => {
  const today = "2026-09-23"; // Wednesday

  it("produces 12 Monday-first weeks ending in the current week", () => {
    const h = buildHeatmap(new Map(), today);
    expect(h.weeks).toHaveLength(12);
    for (const w of h.weeks) expect(w).toHaveLength(7);
    expect(heatmapStart(today)).toBe("2026-07-06");
    expect(h.weeks[0][0].dayISO).toBe("2026-07-06");
    expect(isoWeekday(h.weeks[0][0].dayISO)).toBe(1);
    expect(h.weeks[11][6].dayISO).toBe("2026-09-27");
    expect(h.weeks[11][2]).toMatchObject({ dayISO: today, future: false });
    expect(h.weeks[11][3].future).toBe(true);
    expect(h.weeks.flat().filter((c) => c.future)).toHaveLength(4);
    expect(h).toMatchObject({ max: 0, total: 0, activeDays: 0 });
  });

  it("stays contiguous across a DST change inside the window", () => {
    const h = buildHeatmap(new Map(), "2026-11-04");
    const days = h.weeks.flat().map((c) => c.dayISO);
    expect(new Set(days).size).toBe(84);
    expect(days).toContain("2026-10-25");
    expect(days).toContain("2026-10-26");
  });

  it("counts and buckets days, ignoring data outside the window or in the future", () => {
    const counts = new Map([
      ["2026-07-05", 99], // before the window
      ["2026-07-06", 2],
      ["2026-09-22", 8],
      ["2026-09-23", 4],
      ["2026-09-24", 50], // future
    ]);
    const h = buildHeatmap(counts, today);
    expect(h.max).toBe(8);
    expect(h.total).toBe(14);
    expect(h.activeDays).toBe(3);
    const byDay = new Map(h.weeks.flat().map((c) => [c.dayISO, c]));
    expect(byDay.get("2026-07-06")).toMatchObject({ count: 2, bucket: 1 });
    expect(byDay.get("2026-09-22")).toMatchObject({ count: 8, bucket: 4 });
    expect(byDay.get("2026-09-23")).toMatchObject({ count: 4, bucket: 2 });
    expect(byDay.get("2026-09-24")).toMatchObject({ count: 0, bucket: 0, future: true });
  });
});

describe("buildForecast", () => {
  it("returns 14 days from today and folds overdue cards into today", () => {
    const f = buildForecast(
      new Map([
        ["2026-09-01", 3],
        ["2026-09-23", 2],
        ["2026-09-24", 5],
        ["2026-10-06", 1],
        ["2026-10-07", 9], // day 15: outside
      ]),
      "2026-09-23",
    );
    expect(f).toHaveLength(14);
    expect(f[0]).toEqual({ dayISO: "2026-09-23", due: 5 });
    expect(f[1]).toEqual({ dayISO: "2026-09-24", due: 5 });
    expect(f[13]).toEqual({ dayISO: "2026-10-06", due: 1 });
    expect(f.reduce((a, d) => a + d.due, 0)).toBe(11);
  });

  it("assigns due instants to local days across the EU fall-back", () => {
    const dues = [
      at("2026-10-24T22:30:00Z"), // 00:30 CEST 10-25
      at("2026-10-25T22:30:00Z"), // 23:30 CET 10-25
      at("2026-10-25T23:30:00Z"), // 00:30 CET 10-26
    ];
    const f = buildForecast(countDueByLocalDay(dues, "Europe/Berlin"), "2026-10-24", 3);
    expect(f).toEqual([
      { dayISO: "2026-10-24", due: 0 },
      { dayISO: "2026-10-25", due: 2 },
      { dayISO: "2026-10-26", due: 1 },
    ]);
  });
});

describe("averageGradeByWeekday", () => {
  it("averages ratings per local weekday, Monday first", () => {
    const points = [
      { review: at("2026-09-21T12:00:00Z"), rating: 3 }, // Mon
      { review: at("2026-09-21T13:00:00Z"), rating: 4 }, // Mon
      { review: at("2026-09-27T12:00:00Z"), rating: 1 }, // Sun
      { review: at("2026-09-27T12:00:00Z"), rating: 9 }, // invalid, ignored
    ];
    const w = averageGradeByWeekday(points, "UTC");
    expect(w.map((d) => d.label)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(w[0]).toMatchObject({ weekday: 1, reviews: 2, avg: 3.5 });
    expect(w[1]).toMatchObject({ reviews: 0, avg: null });
    expect(w[6]).toMatchObject({ weekday: 7, reviews: 1, avg: 1 });
  });

  it("uses the local weekday on the US spring-forward weekend", () => {
    // Sun 2026-03-08 23:30 PDT = Mon 06:30 UTC; Sat 2026-03-07 23:30 PST = Sun 07:30 UTC.
    const points = [
      { review: at("2026-03-09T06:30:00Z"), rating: 2 },
      { review: at("2026-03-08T07:30:00Z"), rating: 4 },
    ];
    const la = averageGradeByWeekday(points, "America/Los_Angeles");
    expect(la[6]).toMatchObject({ reviews: 1, avg: 2 }); // Sunday
    expect(la[5]).toMatchObject({ reviews: 1, avg: 4 }); // Saturday
    const utc = averageGradeByWeekday(points, "UTC");
    expect(utc[0]).toMatchObject({ reviews: 1, avg: 2 }); // Monday
    expect(utc[6]).toMatchObject({ reviews: 1, avg: 4 }); // Sunday
  });
});

describe("durations and percentages", () => {
  it("sums durations, treating null and negative as zero", () => {
    expect(totalDurationMs([{ durationMs: 1000 }, { durationMs: null }, { durationMs: -5 }, { durationMs: 2500 }])).toBe(3500);
  });

  it("formats durations", () => {
    expect(formatDuration(0)).toBe("0m");
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(12 * 60_000)).toBe("12m");
    expect(formatDuration(3 * 3_600_000 + 12 * 60_000)).toBe("3h 12m");
  });

  it("computes whole percentages without dividing by zero", () => {
    expect(percent(0, 0)).toBe(0);
    expect(percent(1, 3)).toBe(33);
    expect(percent(2, 3)).toBe(67);
  });
});
