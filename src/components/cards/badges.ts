import type { CardStatus, CardType } from "@/db/schema";

export const TYPE_BADGE: Record<CardType, { label: string; className: string }> = {
  basic: { label: "Basic", className: "bg-zinc-800 text-zinc-300" },
  mcq: { label: "MCQ", className: "bg-sky-500/15 text-sky-300" },
  cloze: { label: "Cloze", className: "bg-violet-500/15 text-violet-300" },
};

export const STATUS_CLASS: Record<CardStatus, string> = {
  active: "text-emerald-400",
  flagged: "text-amber-400",
  retired: "text-zinc-500",
};
