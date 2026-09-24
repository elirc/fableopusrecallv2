import { z } from "zod";
import { getDb } from "@/db";
import { settings } from "@/db/schema";
import { isValidTimeZone } from "@/lib/dates";
import { DEFAULT_MAXIMUM_INTERVAL_DAYS } from "@/lib/fsrs";

/**
 * Blank form fields and nulls become `undefined` so they fail as "Required" instead of
 * `z.coerce.number()` turning "" into 0 (reviews O16/F12). Numeric strings become numbers.
 */
const numberField = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => {
    if (v === null || v === undefined) return undefined;
    if (typeof v === "string") return v.trim() === "" ? undefined : Number(v);
    return v;
  }, schema);

export const settingsSchema = z.object({
  newCardsPerDay: numberField(z.number().int().min(0).max(200)),
  desiredRetention: numberField(z.number().min(0.7).max(0.97)),
  maximumIntervalDays: numberField(z.number().int().min(30).max(36500)),
  timezone: z.string().trim().refine(isValidTimeZone, { message: "Unknown IANA time zone" }),
});

export type Settings = z.infer<typeof settingsSchema>;
type SettingKey = keyof Settings;

// jsonb `settings` rows are keyed by these snake_case names (PLAN-M1 §2).
export const SETTING_KEYS: Record<SettingKey, string> = {
  newCardsPerDay: "new_cards_per_day",
  desiredRetention: "desired_retention",
  maximumIntervalDays: "maximum_interval_days",
  timezone: "timezone",
};

const KEYS = Object.keys(SETTING_KEYS) as SettingKey[];

// Computed once at module load: RECALL_TIMEZONE does not change while the server runs.
const ENV_TIMEZONE = process.env.RECALL_TIMEZONE?.trim();
const DEFAULTS: Readonly<Settings> = Object.freeze({
  newCardsPerDay: 20,
  desiredRetention: 0.9,
  maximumIntervalDays: DEFAULT_MAXIMUM_INTERVAL_DAYS,
  timezone: ENV_TIMEZONE && isValidTimeZone(ENV_TIMEZONE) ? ENV_TIMEZONE : "UTC",
});

export function defaultSettings(): Settings {
  return { ...DEFAULTS };
}

/**
 * Stored rows -> settings, validating each key on its own: a missing or invalid value
 * falls back to that key's default without discarding the other keys.
 */
export function resolveSettings(rows: ReadonlyArray<{ key: string; value: unknown }>): Settings {
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const out = defaultSettings();
  for (const key of KEYS) {
    const raw = byKey.get(SETTING_KEYS[key]);
    if (raw === undefined) continue;
    const parsed = settingsSchema.shape[key].safeParse(raw);
    if (parsed.success) (out as Record<SettingKey, unknown>)[key] = parsed.data;
  }
  return out;
}

export async function getSettings(): Promise<Settings> {
  const rows = await getDb().select().from(settings);
  return resolveSettings(rows);
}

/** Validates the settings form; every field is required. */
export function parseSettingsForm(formData: FormData) {
  return settingsSchema.safeParse(Object.fromEntries(KEYS.map((key) => [key, formData.get(key)])));
}

/** One `settings` row per key, in `SETTING_KEYS` order. */
export function settingsRows(data: Settings): { key: string; value: Settings[SettingKey] }[] {
  return KEYS.map((key) => ({ key: SETTING_KEYS[key], value: data[key] }));
}
