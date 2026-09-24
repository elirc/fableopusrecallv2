import { forwardRef } from "react";
import { formatCountdown } from "@/lib/session";

type Props = {
  msLeft: number;
  learningLeft: number;
  onContinueNow: () => void;
  disabled: boolean;
};

/**
 * Shown instead of "Session complete" while re-queued learning cards are not due yet. The session
 * auto-continues when the next one is due; "Review now" shows it early.
 */
export const LearningWait = forwardRef<HTMLDivElement, Props>(function LearningWait(
  { msLeft, learningLeft, onContinueNow, disabled },
  ref,
) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="mx-auto max-w-md space-y-4 rounded-lg border border-zinc-800 bg-zinc-900 p-6 text-center focus:outline-none"
    >
      <h1 className="text-lg font-semibold">
        Next card in <span className="tabular-nums">{formatCountdown(msLeft)}</span>
      </h1>
      <p className="text-sm text-zinc-400">
        {learningLeft === 1 ? "One card is" : `${learningLeft} cards are`} still in a short learning step. The session
        continues on its own when the next one is due; keep this tab open.
      </p>
      <button
        type="button"
        onClick={onContinueNow}
        disabled={disabled}
        className="rounded-md border border-zinc-700 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
      >
        Review now
      </button>
    </div>
  );
});
