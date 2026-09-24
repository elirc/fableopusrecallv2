import { describe, expect, it } from "vitest";
import { addDays, isValidTimeZone, localDayISO, startOfLocalDayUTC } from "@/lib/dates";
import { todayBounds } from "@/lib/queries/today";

const HOUR = 3_600_000;
const MINUTE = 60_000;

describe("localDayISO", () => {
  it("reports the local day across UTC midnight", () => {
    const t = new Date("2026-09-17T23:30:00Z");
    expect(localDayISO(t, "UTC")).toBe("2026-09-17");
    expect(localDayISO(t, "Europe/Berlin")).toBe("2026-09-18");
    expect(localDayISO(t, "America/Los_Angeles")).toBe("2026-09-17");

    const early = new Date("2026-09-18T03:30:00Z");
    expect(localDayISO(early, "America/Los_Angeles")).toBe("2026-09-17");
    expect(localDayISO(early, "Asia/Tokyo")).toBe("2026-09-18");
  });
});

describe("startOfLocalDayUTC", () => {
  it("returns the UTC instant of local midnight", () => {
    expect(startOfLocalDayUTC("2026-09-17", "UTC").toISOString()).toBe("2026-09-17T00:00:00.000Z");
    expect(startOfLocalDayUTC("2026-09-17", "Europe/Berlin").toISOString()).toBe("2026-09-16T22:00:00.000Z");
    expect(startOfLocalDayUTC("2026-09-17", "America/Los_Angeles").toISOString()).toBe("2026-09-17T07:00:00.000Z");
    expect(startOfLocalDayUTC("2026-01-17", "America/Los_Angeles").toISOString()).toBe("2026-01-17T08:00:00.000Z");
    expect(startOfLocalDayUTC("2026-09-17", "Asia/Kolkata").toISOString()).toBe("2026-09-16T18:30:00.000Z");
  });

  it("handles DST transition days", () => {
    // US DST starts 2026-03-08; local midnight is still PST (-8).
    expect(startOfLocalDayUTC("2026-03-08", "America/Los_Angeles").toISOString()).toBe("2026-03-08T08:00:00.000Z");
    expect(startOfLocalDayUTC("2026-03-09", "America/Los_Angeles").toISOString()).toBe("2026-03-09T07:00:00.000Z");
  });

  it("round-trips with localDayISO", () => {
    for (const tz of ["UTC", "Europe/Berlin", "America/New_York", "Australia/Sydney"]) {
      const start = startOfLocalDayUTC("2026-09-17", tz);
      expect(localDayISO(start, tz)).toBe("2026-09-17");
      expect(localDayISO(new Date(start.getTime() - 1), tz)).toBe("2026-09-16");
    }
  });

  // Review O9 / F6: zones whose DST jump happens at local midnight, so 00:00 does not exist
  // and the day starts at 01:00 local.
  it.each([
    ["America/Santiago", "2026-09-06", "2026-09-06T04:00:00.000Z"],
    ["America/Havana", "2026-03-08", "2026-03-08T05:00:00.000Z"],
    ["Atlantic/Azores", "2026-03-29", "2026-03-29T01:00:00.000Z"],
  ])("%s %s (midnight skipped) starts at the first instant of the day", (tz, day, expected) => {
    const start = startOfLocalDayUTC(day, tz);
    expect(start.toISOString()).toBe(expected);
    expect(localDayISO(start, tz)).toBe(day);
    expect(localDayISO(new Date(start.getTime() - 1), tz)).toBe(addDays(day, -1));
  });
});

describe("day lengths", () => {
  const length = (day: string, tz: string) =>
    (startOfLocalDayUTC(addDays(day, 1), tz).getTime() - startOfLocalDayUTC(day, tz).getTime()) / HOUR;

  it("spring-forward days are 23 h and fall-back days 25 h", () => {
    expect(length("2026-03-29", "Europe/Berlin")).toBe(23);
    expect(length("2026-10-25", "Europe/Berlin")).toBe(25);
    expect(length("2026-03-08", "America/Los_Angeles")).toBe(23);
    expect(length("2026-11-01", "America/Los_Angeles")).toBe(25);
    expect(length("2026-09-06", "America/Santiago")).toBe(23);
    expect(length("2026-10-04", "Australia/Lord_Howe")).toBe(23.5);
    expect(length("2026-09-17", "Asia/Kathmandu")).toBe(24);
  });

  it("todayBounds spans the whole local day", () => {
    const fall = todayBounds(new Date("2026-11-01T12:00:00Z"), "America/Los_Angeles");
    expect(fall.dayISO).toBe("2026-11-01");
    expect((fall.end.getTime() - fall.start.getTime()) / HOUR).toBe(25);
    const spring = todayBounds(new Date("2026-03-29T12:00:00Z"), "Europe/Berlin");
    expect((spring.end.getTime() - spring.start.getTime()) / HOUR).toBe(23);
  });
});

describe("bounds membership equals localDayISO (minute sweep)", () => {
  it.each([
    ["America/Santiago", "2026-09-06"],
    ["America/Santiago", "2026-04-05"],
    ["America/Havana", "2026-03-08"],
    ["America/Havana", "2026-11-01"],
    ["Atlantic/Azores", "2026-03-29"],
    ["Atlantic/Azores", "2026-10-25"],
    ["Europe/Berlin", "2026-03-29"],
    ["America/Los_Angeles", "2026-11-01"],
    ["Australia/Lord_Howe", "2026-10-04"],
    ["Asia/Kathmandu", "2026-09-17"],
  ])("%s %s", (tz, day) => {
    const start = startOfLocalDayUTC(day, tz).getTime();
    const end = startOfLocalDayUTC(addDays(day, 1), tz).getTime();
    for (let t = start - 3 * HOUR; t < end + 3 * HOUR; t += MINUTE) {
      const inBounds = t >= start && t < end;
      expect(inBounds, new Date(t).toISOString()).toBe(localDayISO(new Date(t), tz) === day);
    }
  });
});

describe("every IANA zone, every 2026 transition", () => {
  // Wall-clock minus UTC in minutes at `t`; cheap enough to probe weekly and bisect.
  const fmts = new Map<string, Intl.DateTimeFormat>();
  const offsetMinutes = (t: number, tz: string) => {
    let f = fmts.get(tz);
    if (!f) fmts.set(tz, (f = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })));
    const name = f.formatToParts(new Date(t)).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
    const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
    return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
  };

  it("startOfLocalDayUTC is the first instant of the local day on and around every offset change", () => {
    const yearStart = Date.UTC(2026, 0, 1);
    const yearEnd = Date.UTC(2027, 0, 1);
    const WEEK = 7 * 24 * HOUR;
    const bad: string[] = [];
    let checkedDays = 0;
    for (const tz of Intl.supportedValuesOf("timeZone")) {
      const days = new Set(["2026-01-01", "2026-06-15"]);
      for (let a = yearStart; a < yearEnd; a += WEEK) {
        let lo = a;
        let hi = Math.min(a + WEEK, yearEnd);
        if (offsetMinutes(lo, tz) === offsetMinutes(hi, tz)) continue;
        while (hi - lo > MINUTE) {
          const mid = lo + Math.floor((hi - lo) / 2 / MINUTE) * MINUTE;
          if (offsetMinutes(mid, tz) === offsetMinutes(lo, tz)) lo = mid;
          else hi = mid;
        }
        const day = localDayISO(new Date(hi), tz);
        for (const d of [-1, 0, 1]) days.add(addDays(day, d));
      }
      for (const day of days) {
        checkedDays++;
        const start = startOfLocalDayUTC(day, tz);
        if (localDayISO(start, tz) !== day || localDayISO(new Date(start.getTime() - 1), tz) === day) {
          bad.push(`${tz} ${day} -> ${start.toISOString()}`);
        }
      }
    }
    expect(checkedDays).toBeGreaterThan(1000);
    expect(bad).toEqual([]);
  }, 60_000);
});

describe("addDays / isValidTimeZone", () => {
  it("adds calendar days", () => {
    expect(addDays("2026-09-17", 1)).toBe("2026-09-18");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-09-17", -30)).toBe("2026-08-18");
  });

  it("validates IANA zones", () => {
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("Europe/Berlin")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });
});
