import { describe, expect, it } from "vitest";
import { DEFAULT_MAXIMUM_INTERVAL_DAYS } from "@/lib/fsrs";
import { defaultSettings, parseSettingsForm, resolveSettings, SETTING_KEYS, settingsRows, settingsSchema } from "@/lib/settings";

const valid = { newCardsPerDay: "20", desiredRetention: "0.9", maximumIntervalDays: "365", timezone: "Europe/Berlin" };
const form = (values: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
};

describe("settingsSchema", () => {
  it("parses form strings", () => {
    expect(settingsSchema.parse(valid)).toEqual({
      newCardsPerDay: 20,
      desiredRetention: 0.9,
      maximumIntervalDays: 365,
      timezone: "Europe/Berlin",
    });
  });

  // Reviews O16 / F12: z.coerce.number() turned "" into 0 and saved it.
  it.each(["", "   ", null, undefined])("rejects %j for newCardsPerDay instead of saving 0", (v) => {
    expect(settingsSchema.safeParse({ ...valid, newCardsPerDay: v }).success).toBe(false);
  });

  it.each(["", null])("rejects %j for the other numeric fields", (v) => {
    expect(settingsSchema.safeParse({ ...valid, desiredRetention: v }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...valid, maximumIntervalDays: v }).success).toBe(false);
  });

  it("still accepts an explicit 0 new cards per day", () => {
    expect(settingsSchema.parse({ ...valid, newCardsPerDay: "0" }).newCardsPerDay).toBe(0);
  });

  it("rejects non-numeric and fractional counts", () => {
    expect(settingsSchema.safeParse({ ...valid, newCardsPerDay: "abc" }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...valid, newCardsPerDay: "2.5" }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...valid, newCardsPerDay: "201" }).success).toBe(false);
  });

  it("bounds desired retention to 0.70-0.97", () => {
    expect(settingsSchema.safeParse({ ...valid, desiredRetention: "0.69" }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...valid, desiredRetention: "0.98" }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...valid, desiredRetention: "0.7" }).success).toBe(true);
    expect(settingsSchema.safeParse({ ...valid, desiredRetention: "0.97" }).success).toBe(true);
  });

  it("bounds maximum interval to 30-36500 whole days", () => {
    expect(settingsSchema.safeParse({ ...valid, maximumIntervalDays: "29" }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...valid, maximumIntervalDays: "36501" }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...valid, maximumIntervalDays: "90.5" }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...valid, maximumIntervalDays: "30" }).success).toBe(true);
    expect(settingsSchema.safeParse({ ...valid, maximumIntervalDays: "36500" }).success).toBe(true);
  });

  it("validates and trims the time zone", () => {
    expect(settingsSchema.safeParse({ ...valid, timezone: "Mars/Olympus" }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...valid, timezone: "" }).success).toBe(false);
    expect(settingsSchema.parse({ ...valid, timezone: "  Asia/Tokyo " }).timezone).toBe("Asia/Tokyo");
  });
});

describe("defaultSettings", () => {
  it("has the documented defaults", () => {
    const d = defaultSettings();
    expect(d.newCardsPerDay).toBe(20);
    expect(d.desiredRetention).toBe(0.9);
    expect(d.maximumIntervalDays).toBe(365);
    expect(d.maximumIntervalDays).toBe(DEFAULT_MAXIMUM_INTERVAL_DAYS);
    expect(settingsSchema.safeParse(d).success).toBe(true);
  });

  it("returns a fresh object each call", () => {
    const a = defaultSettings();
    a.newCardsPerDay = 99;
    expect(defaultSettings().newCardsPerDay).toBe(20);
  });
});

// Review F12: one bad stored value used to reset every setting to its default.
describe("resolveSettings", () => {
  const defaults = defaultSettings();

  it("uses stored values", () => {
    const rows = [
      { key: SETTING_KEYS.newCardsPerDay, value: 5 },
      { key: SETTING_KEYS.desiredRetention, value: 0.85 },
      { key: SETTING_KEYS.maximumIntervalDays, value: 1000 },
      { key: SETTING_KEYS.timezone, value: "Asia/Tokyo" },
    ];
    expect(resolveSettings(rows)).toEqual({
      newCardsPerDay: 5,
      desiredRetention: 0.85,
      maximumIntervalDays: 1000,
      timezone: "Asia/Tokyo",
    });
  });

  it("falls back per key when one stored value is invalid", () => {
    const rows = [
      { key: SETTING_KEYS.newCardsPerDay, value: 5 },
      { key: SETTING_KEYS.desiredRetention, value: 0.85 },
      { key: SETTING_KEYS.timezone, value: "Not/AZone" },
    ];
    expect(resolveSettings(rows)).toEqual({
      newCardsPerDay: 5,
      desiredRetention: 0.85,
      maximumIntervalDays: defaults.maximumIntervalDays,
      timezone: defaults.timezone,
    });
  });

  it("falls back for missing, null and out-of-range values and ignores unknown keys", () => {
    const rows = [
      { key: SETTING_KEYS.newCardsPerDay, value: null },
      { key: SETTING_KEYS.desiredRetention, value: 5 },
      { key: SETTING_KEYS.maximumIntervalDays, value: "" },
      { key: "something_else", value: 1 },
    ];
    expect(resolveSettings(rows)).toEqual(defaults);
    expect(resolveSettings([])).toEqual(defaults);
  });
});

describe("parseSettingsForm / settingsRows", () => {
  it("parses a submitted form and maps it to one row per key", () => {
    const parsed = parseSettingsForm(form(valid));
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(settingsRows(parsed.data)).toEqual([
      { key: "new_cards_per_day", value: 20 },
      { key: "desired_retention", value: 0.9 },
      { key: "maximum_interval_days", value: 365 },
      { key: "timezone", value: "Europe/Berlin" },
    ]);
  });

  it("reports each invalid field", () => {
    const parsed = parseSettingsForm(form({ ...valid, newCardsPerDay: "", maximumIntervalDays: "5" }));
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const paths = parsed.error.issues.map((i) => i.path.join("."));
    expect(paths).toContain("newCardsPerDay");
    expect(paths).toContain("maximumIntervalDays");
  });

  it("rejects a form with a field missing", () => {
    const { maximumIntervalDays: _omit, ...rest } = valid;
    void _omit;
    expect(parseSettingsForm(form(rest)).success).toBe(false);
  });
});
