import type { CardPayload, CardType } from "@/db/schema";
import type { Rating } from "@/lib/xp";

export type SessionCard = {
  card: {
    id: number;
    type: CardType;
    prompt: string;
    answer: string;
    explanation: string;
    payload: CardPayload;
    tags: string[];
    difficulty: number;
  };
  state: { state: number; reps: number; lapses: number; dueISO: string };
  lessonTitle: string;
  moduleTitle: string;
  trackTitle: string;
  previewLabels: Record<Rating, string>;
};

export type QueueInput<T> = { due: T[]; fresh: T[]; cap: number; introducedToday: number };

/** Due cards first (never capped), then new cards up to today's remaining allowance. */
export function buildQueue<T>({ due, fresh, cap, introducedToday }: QueueInput<T>): T[] {
  const remaining = Math.max(0, cap - introducedToday);
  return [...due, ...fresh.slice(0, remaining)];
}
