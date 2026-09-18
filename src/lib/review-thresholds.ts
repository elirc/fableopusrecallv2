export type ScoreStatus = { status: "active" | "rejected"; tags: string[] };

/** M2 reviewer score -> load decision: >=4 active; 3 active but tagged for polish; <=2 rejected. */
export function statusForScore(score: number): ScoreStatus {
  if (score >= 4) return { status: "active", tags: [] };
  if (score === 3) return { status: "active", tags: ["needs-polish"] };
  return { status: "rejected", tags: [] };
}
