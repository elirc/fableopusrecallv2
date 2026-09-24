const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

type WallClock = { y: number; m: number; d: number; h: number; mi: number; s: number };

// Constructing an Intl.DateTimeFormat is far more expensive than using one; cache per zone.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let fmt = formatters.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, fmt);
  }
  return fmt;
}

function partsIn(date: Date, tz: string): WallClock {
  const parts = formatterFor(tz).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour"), mi: get("minute"), s: get("second") };
}

/** "YYYY-MM-DD" for `date` as seen on a wall clock in `tz`. */
export function localDayISO(date: Date, tz: string): string {
  const { y, m, d } = partsIn(date, tz);
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Milliseconds that `tz` is ahead of UTC at the given instant. */
function offsetAt(instant: number, tz: string): number {
  const p = partsIn(new Date(instant), tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** The UTC instant at which the local day `dayISO` begins in `tz`. */
export function startOfLocalDayUTC(dayISO: string, tz: string): Date {
  const [y, m, d] = dayISO.split("-").map(Number);
  const naive = Date.UTC(y, m - 1, d);
  // Two passes handle a DST transition between the naive guess and the true midnight.
  let guess = naive - offsetAt(naive, tz);
  guess = naive - offsetAt(guess, tz);
  // When the DST jump happens at 00:00 (Santiago, Havana, Azores), local midnight does not
  // exist and the passes above land in the previous day; the day starts at the jump.
  for (let i = 0; i < 3 && localDayISO(new Date(guess), tz) < dayISO; i++) guess += HOUR_MS;
  return new Date(guess);
}

export function addDays(dayISO: string, days: number): string {
  const [y, m, d] = dayISO.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

export function isValidTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== "string") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
