"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { settings } from "@/db/schema";
import { assertAuthenticated } from "@/lib/actions/guard";
import { parseSettingsForm, settingsRows } from "@/lib/settings";

export async function saveSettings(formData: FormData): Promise<void> {
  await assertAuthenticated();
  const parsed = parseSettingsForm(formData);
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    redirect(`/settings?error=${encodeURIComponent(message)}`);
  }

  const db = getDb();
  const [first, ...rest] = settingsRows(parsed.data).map((row) =>
    db.insert(settings).values(row).onConflictDoUpdate({ target: settings.key, set: { value: row.value } }),
  );
  await db.batch([first, ...rest]);
  revalidatePath("/settings");
  redirect("/settings?saved=1");
}
