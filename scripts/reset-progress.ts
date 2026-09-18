import { getDb } from "@/db";
import { cardStates, reviewLogs, userStats } from "@/db/schema";
import { loadEnv } from "./lib/env";

loadEnv();

// Wipes learning progress (review logs, scheduling state, XP/streak). Content and flags are kept.
async function main() {
  if (!process.argv.includes("--yes")) {
    console.error("This deletes all review history and resets every card to New.");
    console.error("Re-run with --yes to confirm:  pnpm reset-progress --yes");
    process.exit(1);
  }
  const db = getDb();
  const now = new Date();
  await db.batch([
    db.delete(reviewLogs),
    db.update(cardStates).set({
      due: now,
      stability: 0,
      difficulty: 0,
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      state: 0,
      lastReview: null,
    }),
    db.update(userStats).set({ xp: 0, currentStreak: 0, longestStreak: 0, lastActivityDate: null, freezeWeek: null }),
  ]);
  console.log("Progress reset: review logs deleted, card states reset to New, user stats zeroed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
