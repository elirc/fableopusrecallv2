import { loadStats } from "@/lib/queries/stats";

export const dynamic = "force-dynamic";

const RATING_LABELS: Record<1 | 2 | 3 | 4, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };
const RATING_COLORS: Record<1 | 2 | 3 | 4, string> = { 1: "bg-red-500", 2: "bg-amber-500", 3: "bg-emerald-500", 4: "bg-sky-500" };
const STATE_LABELS: Record<0 | 1 | 2 | 3, string> = { 0: "New", 1: "Learning", 2: "Review", 3: "Relearning" };

function HBar({ label, value, max, color }: { label: string; value: number; max: number; color: string }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="w-24 text-zinc-300">{label}</span>
      <div className="h-2.5 flex-1 overflow-hidden rounded bg-zinc-800">
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-12 text-right tabular-nums text-zinc-400">{value}</span>
    </div>
  );
}

export default async function StatsPage() {
  const s = await loadStats();
  const maxDay = Math.max(1, ...s.days.map((d) => d.reviews));
  const maxRating = Math.max(1, ...Object.values(s.ratings));
  const maxState = Math.max(1, ...Object.values(s.states));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">Stats</h1>
        <span className="text-sm text-zinc-400">
          {s.totalReviews} reviews · {s.xp} XP
        </span>
      </div>

      <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <h2 className="text-sm font-medium text-zinc-300">Reviews per day (last 30 days)</h2>
        <div className="mt-4 flex h-32 items-end gap-0.5">
          {s.days.map((d) => (
            <div key={d.dayISO} className="group relative flex h-full flex-1 items-end" title={`${d.dayISO}: ${d.reviews}`}>
              <div
                className="w-full rounded-t bg-emerald-500/80 group-hover:bg-emerald-400"
                style={{ height: `${Math.max(d.reviews > 0 ? 4 : 0, Math.round((d.reviews / maxDay) * 100))}%` }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-xs text-zinc-500">
          <span>{s.days[0]?.dayISO}</span>
          <span>{s.days[s.days.length - 1]?.dayISO}</span>
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900 p-4">
          <h2 className="text-sm font-medium text-zinc-300">Rating distribution</h2>
          {([1, 2, 3, 4] as const).map((r) => (
            <HBar key={r} label={RATING_LABELS[r]} value={s.ratings[r]} max={maxRating} color={RATING_COLORS[r]} />
          ))}
        </section>

        <section className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900 p-4">
          <h2 className="text-sm font-medium text-zinc-300">Cards by FSRS state</h2>
          {([0, 1, 2, 3] as const).map((st) => (
            <HBar key={st} label={STATE_LABELS[st]} value={s.states[st]} max={maxState} color="bg-sky-500" />
          ))}
        </section>
      </div>
    </div>
  );
}
