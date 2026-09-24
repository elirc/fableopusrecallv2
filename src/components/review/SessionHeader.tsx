import { useEffect, useState } from "react";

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
  scopeLabel: string;
  breadcrumb?: string;
  onHelp: () => void;
};

export function SessionHeader({ done, total, dueLeft, newLeft, scopeLabel, breadcrumb, onHelp }: Props) {
  // Starts at 0 on both server and client render, then ticks from mount, so hydration matches.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const t = setInterval(() => setElapsed(Date.now() - start), 1000);
    return () => clearInterval(t);
  }, []);

  const position = Math.min(done + 1, total);
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
        <span className="tabular-nums">
          <span className="font-medium text-zinc-300">
            {position} / {total}
          </span>{" "}
          · {dueLeft} due · {newLeft} new left · {formatElapsed(elapsed)}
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
      <div
        className="h-1 overflow-hidden rounded bg-zinc-800"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
      </div>
      {breadcrumb ? <div className="truncate text-xs text-zinc-500">{breadcrumb}</div> : null}
    </div>
  );
}
