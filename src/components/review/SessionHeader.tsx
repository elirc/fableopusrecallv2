import { useEffect, useState } from "react";
import { Bar } from "@/components/ui/Bar";

function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

type Props = {
  done: number;
  total: number;
  dueLeft: number;
  newLeft: number;
  /** Cards re-queued in this session (learning steps) still to come. */
  learningLeft: number;
  scopeLabel: string;
  breadcrumb?: string;
  onHelp: () => void;
};

export function SessionHeader({ done, total, dueLeft, newLeft, learningLeft, scopeLabel, breadcrumb, onHelp }: Props) {
  // Starts at 0 on both server and client render, then ticks from mount, so hydration matches.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const t = setInterval(() => setElapsed(Date.now() - start), 1000);
    return () => clearInterval(t);
  }, []);

  const position = Math.min(done + 1, total);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
        <span className="tabular-nums">
          <span className="font-medium text-zinc-300">
            {position} / {total}
          </span>{" "}
          · {dueLeft} due · {newLeft} new left{learningLeft > 0 ? ` · ${learningLeft} learning` : ""} ·{" "}
          {formatElapsed(elapsed)}
        </span>
        <span className="flex items-center gap-2">
          <span className="truncate">{scopeLabel}</span>
          <button
            type="button"
            onClick={onHelp}
            aria-label="Keyboard shortcuts"
            className="rounded border border-zinc-700 px-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            ?
          </button>
        </span>
      </div>
      <Bar value={done} max={total} label="Session progress" valueText={`${done} of ${total} cards done`} />
      {breadcrumb ? <div className="truncate text-xs text-zinc-500">{breadcrumb}</div> : null}
    </div>
  );
}
