"use client";

import { useState, useTransition } from "react";
import type { CardStatus } from "@/db/schema";
import { resetCardProgress, resolveFlag, setCardStatus, type ActionResult } from "@/lib/actions/cards";

const STATUS_BUTTONS: { status: CardStatus; label: string; className: string }[] = [
  { status: "active", label: "Activate", className: "border-emerald-500/60 hover:bg-emerald-500/10" },
  { status: "flagged", label: "Mark flagged", className: "border-amber-500/60 hover:bg-amber-500/10" },
  { status: "retired", label: "Retire", className: "border-zinc-600 hover:bg-zinc-800" },
];

const button =
  "rounded-md border px-2.5 py-1 text-sm transition focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50";

function useAction() {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<ActionResult>) => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await fn();
        if (!result.ok) setError(result.error);
      } catch (err) {
        console.error(err);
        setError("That failed. Check your connection and try again.");
      }
    });
  };
  return { pending, error, run };
}

export function CardStatusActions({ cardId, status, hasProgress }: { cardId: number; status: CardStatus; hasProgress: boolean }) {
  const { pending, error, run } = useAction();

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {STATUS_BUTTONS.filter((b) => b.status !== status).map((b) => (
          <button
            key={b.status}
            type="button"
            disabled={pending}
            onClick={() => run(() => setCardStatus(cardId, b.status))}
            className={`${button} ${b.className}`}
          >
            {b.label}
          </button>
        ))}
        <button
          type="button"
          disabled={pending || !hasProgress}
          title={hasProgress ? undefined : "This card has no progress to reset"}
          onClick={() => {
            if (window.confirm("Reset this card to new and delete its review history? This cannot be undone.")) {
              run(() => resetCardProgress(cardId));
            }
          }}
          className={`${button} border-red-500/60 text-red-300 hover:bg-red-500/10`}
        >
          Reset progress
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function ResolveFlagButton({ flagId }: { flagId: number }) {
  const { pending, error, run } = useAction();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => run(() => resolveFlag(flagId))}
        className={`${button} border-zinc-600 px-2 py-0.5 text-xs text-zinc-300 hover:bg-zinc-800`}
      >
        {pending ? "Resolving…" : "Resolve"}
      </button>
      {error ? <span className="text-xs text-red-400">{error}</span> : null}
    </span>
  );
}
