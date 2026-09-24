import { Fragment } from "react";
import { BLANK } from "@/lib/cards/constants";
import type { SessionCard } from "@/lib/session";
import { Explanation, Prompt } from "@/components/review/parts";

type Props = {
  card: SessionCard["card"];
  revealed: boolean;
  typed?: string;
  onType?: (value: string) => void;
  onReveal?: () => void;
  /** Browse mode: show the reference answer only, no "you typed" column. */
  readOnly?: boolean;
};

export function ClozeCard({ card, revealed, typed = "", onType, onReveal, readOnly = false }: Props) {
  const code = card.payload.code ?? "";
  const language = card.payload.language ?? "";
  const segments = code.split(BLANK);
  const answers = card.answer.split(" | ");

  return (
    <div className="space-y-5">
      <Prompt text={card.prompt} />
      <pre className="overflow-x-auto rounded-md border border-zinc-800 bg-zinc-950 p-3 font-mono text-sm leading-relaxed">
        <span className="float-right text-xs text-zinc-600">{language}</span>
        {segments.map((seg, i) => (
          <Fragment key={i}>
            {seg}
            {i < segments.length - 1 ? (
              revealed ? (
                <span className="rounded bg-emerald-500/20 px-1 text-emerald-300">{answers[i] ?? "?"}</span>
              ) : (
                <span className="rounded bg-amber-500/20 px-1 text-amber-300">{BLANK}</span>
              )
            ) : null}
          </Fragment>
        ))}
      </pre>
      {revealed ? (
        <div className="space-y-3 border-t border-zinc-800 pt-4">
          <div className={`grid gap-2 text-sm ${readOnly ? "" : "sm:grid-cols-2"}`}>
            {readOnly ? null : (
              <div>
                <div className="text-xs uppercase tracking-wide text-zinc-500">You typed</div>
                <pre className="mt-1 whitespace-pre-wrap font-mono text-zinc-300">{typed.trim() || "—"}</pre>
              </div>
            )}
            <div>
              <div className="text-xs uppercase tracking-wide text-zinc-500">Reference</div>
              <pre className="mt-1 whitespace-pre-wrap font-mono text-emerald-300">{card.answer}</pre>
            </div>
          </div>
          <Explanation text={card.explanation} />
        </div>
      ) : (
        <label className="block space-y-1.5">
          <span className="text-sm text-zinc-500">
            Type the blank{answers.length > 1 ? "s, separated by ' | '" : ""}. Enter reveals, Shift+Enter for a newline.
          </span>
          <textarea
            value={typed}
            onChange={(e) => onType?.(e.target.value)}
            onKeyDown={(e) => {
              // An IME confirming a composition also sends Enter; it must not reveal the card.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey && !e.repeat) {
                e.preventDefault();
                onReveal?.();
              }
            }}
            rows={2}
            autoFocus
            aria-label="Your answer for the blank"
            spellCheck={false}
            className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 outline-none focus:border-emerald-500"
          />
        </label>
      )}
    </div>
  );
}
