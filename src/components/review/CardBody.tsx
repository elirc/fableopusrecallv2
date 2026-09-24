"use client";

import { BasicCard } from "@/components/review/BasicCard";
import { ClozeCard } from "@/components/review/ClozeCard";
import { McqCard } from "@/components/review/McqCard";
import type { SessionCard } from "@/lib/session";

export type CardBodyProps = {
  card: SessionCard["card"];
  revealed: boolean;
  /** Browse mode (card browser): answer shown, no inputs, nothing judged. */
  readOnly?: boolean;
  selected?: number | null;
  onSelect?: (index: number) => void;
  typed?: string;
  onType?: (value: string) => void;
  onReveal?: () => void;
  /** MCQ only: seeded display order (`mcqSeed(card.id, reps)` in the session); stored order when undefined. */
  shuffleSeed?: number;
};

/**
 * Type switch shared by the review session and the card browser. A client component so the
 * server-rendered browser can use it with serialisable props only (card, revealed, readOnly, shuffleSeed).
 */
export function CardBody({ card, revealed, readOnly = false, selected = null, onSelect, typed, onType, onReveal, shuffleSeed }: CardBodyProps) {
  switch (card.type) {
    case "basic":
      return <BasicCard card={card} revealed={revealed} />;
    case "mcq":
      return <McqCard card={card} revealed={revealed} selected={selected} onSelect={onSelect} readOnly={readOnly} shuffleSeed={shuffleSeed} />;
    case "cloze":
      return (
        <ClozeCard card={card} revealed={revealed} typed={typed} onType={onType} onReveal={onReveal} readOnly={readOnly} />
      );
  }
}
