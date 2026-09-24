import type { SessionCard } from "@/lib/session";
import { Explanation, Prompt } from "@/components/review/parts";

const LETTERS = ["A", "B", "C", "D"] as const;

type Props = {
  card: SessionCard["card"];
  revealed: boolean;
  selected: number | null;
  onSelect?: (index: number) => void;
  /** Browse mode: show the key without judging a pick. */
  readOnly?: boolean;
};

export function McqCard({ card, revealed, selected, onSelect, readOnly = false }: Props) {
  const choices = card.payload.choices ?? [];
  const answerIndex = card.payload.answerIndex ?? -1;
  const correct = selected !== null && selected === answerIndex;

  return (
    <div className="space-y-5">
      <Prompt text={card.prompt} />
      <ul className="space-y-2">
        {choices.map((choice, i) => {
          const isAnswer = revealed && i === answerIndex;
          const isWrongPick = revealed && selected === i && i !== answerIndex;
          const border = isAnswer
            ? "border-emerald-500 bg-emerald-500/10"
            : isWrongPick
              ? "border-red-500 bg-red-500/10"
              : selected === i
                ? "border-zinc-400"
                : "border-zinc-800 hover:border-zinc-600";
          return (
            <li key={i}>
              <button
                type="button"
                disabled={revealed || readOnly}
                onClick={() => onSelect?.(i)}
                className={`flex w-full items-start gap-3 rounded-md border px-3 py-2 text-left text-sm transition focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:cursor-default ${border}`}
              >
                <kbd className="mt-0.5 rounded bg-zinc-800 px-1.5 text-xs text-zinc-400">{LETTERS[i]}</kbd>
                <span className="whitespace-pre-wrap">{choice}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {revealed ? (
        <div className="space-y-3 border-t border-zinc-800 pt-4">
          {readOnly ? (
            <p className="text-sm font-medium text-emerald-400">
              {answerIndex >= 0 ? `Answer: ${LETTERS[answerIndex]}` : "No answer key"}
            </p>
          ) : (
            <p className={`text-sm font-medium ${correct ? "text-emerald-400" : "text-red-400"}`}>
              {selected === null ? "Not answered" : correct ? "Correct" : "Incorrect"}
              {answerIndex >= 0 ? ` — answer: ${LETTERS[answerIndex]}` : ""}
            </p>
          )}
          <Explanation text={card.explanation} />
        </div>
      ) : (
        <p className="text-sm text-zinc-500">Pick with A–D or 1–4.</p>
      )}
    </div>
  );
}
