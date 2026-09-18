import { describe, expect, it } from "vitest";
import { addDays, isValidTimeZone, localDayISO, startOfLocalDayUTC } from "@/lib/dates";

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
