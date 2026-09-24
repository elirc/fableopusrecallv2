import type { SessionCard } from "@/lib/session";
import { Explanation, Prompt } from "@/components/review/parts";
import { renderInline } from "@/lib/inline-code";

export function BasicCard({ card, revealed }: { card: SessionCard["card"]; revealed: boolean }) {
  return (
    <div className="space-y-5">
      <Prompt text={card.prompt} />
      {revealed ? (
        <div className="space-y-4 border-t border-zinc-800 pt-5">
          <p className="whitespace-pre-wrap text-lg text-emerald-300">{renderInline(card.answer)}</p>
          <Explanation text={card.explanation} />
        </div>
      ) : (
        <p className="text-sm text-zinc-500">Think of the answer, then press Space to reveal.</p>
      )}
    </div>
  );
}
