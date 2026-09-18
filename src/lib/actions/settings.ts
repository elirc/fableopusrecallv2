"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { settings } from "@/db/schema";
import { assertAuthenticated } from "@/lib/actions/guard";
import { SETTING_KEYS, settingsSchema } from "@/lib/settings";

export async function saveSettings(formData: FormData): Promise<void> {
  await assertAuthenticated();
  const parsed = settingsSchema.safeParse({
    newCardsPerDay: formData.get("newCardsPerDay"),
    desiredRetention: formData.get("desiredRetention"),
    timezone: formData.get("timezone"),
  });
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    redirect(`/settings?error=${encodeURIComponent(message)}`);
  }

  const db = getDb();
  const rows = [
    { key: SETTING_KEYS.newCardsPerDay, value: parsed.data.newCardsPerDay },
    { key: SETTING_KEYS.desiredRetention, value: parsed.data.desiredRetention },
    { key: SETTING_KEYS.timezone, value: parsed.data.timezone },
  ];
  await db.batch([
    db.insert(settings).values(rows[0]).onConflictDoUpdate({ target: settings.key, set: { value: rows[0].value } }),
    db.insert(settings).values(rows[1]).onConflictDoUpdate({ target: settings.key, set: { value: rows[1].value } }),
    db.insert(settings).values(rows[2]).onConflictDoUpdate({ target: settings.key, set: { value: rows[2].value } }),
  ]);
  revalidatePath("/settings");
  redirect("/settings?saved=1");
}
