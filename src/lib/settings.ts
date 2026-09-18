import { z } from "zod";
import { getDb } from "@/db";
import { settings } from "@/db/schema";
import { isValidTimeZone } from "@/lib/dates";

export const settingsSchema = z.object({
  newCardsPerDay: z.coerce.number().int().min(0).max(200),
  desiredRetention: z.coerce.number().min(0.7).max(0.97),
  timezone: z.string().trim().refine(isValidTimeZone, { message: "Unknown IANA time zone" }),
});

export type Settings = z.infer<typeof settingsSchema>;

// jsonb `settings` rows are keyed by these snake_case names (PLAN-M1 §2).
export const SETTING_KEYS: Record<keyof Settings, string> = {
  newCardsPerDay: "new_cards_per_day",
  desiredRetention: "desired_retention",
  timezone: "timezone",
};

export function defaultSettings(): Settings {
  const envTz = process.env.RECALL_TIMEZONE;
  return {
    newCardsPerDay: 20,
    desiredRetention: 0.9,
    timezone: envTz && isValidTimeZone(envTz) ? envTz : "UTC",
  };
}

export async function getSettings(): Promise<Settings> {
  const rows = await getDb().select().from(settings);
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const defaults = defaultSettings();
  const merged = {
    newCardsPerDay: byKey.get(SETTING_KEYS.newCardsPerDay) ?? defaults.newCardsPerDay,
    desiredRetention: byKey.get(SETTING_KEYS.desiredRetention) ?? defaults.desiredRetention,
    timezone: byKey.get(SETTING_KEYS.timezone) ?? defaults.timezone,
  };
  const parsed = settingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : defaults;
}
