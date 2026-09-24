import { Bar } from "@/components/ui/Bar";
import { loadStats } from "@/lib/queries/stats";
import { HEATMAP_WEEKS, formatDuration, type HeatBucket, type Heatmap } from "@/lib/stats";

export const dynamic = "force-dynamic";

const RATING_LABELS: Record<1 | 2 | 3 | 4, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };
const RATING_COLORS: Record<1 | 2 | 3 | 4, string> = { 1: "bg-red-500", 2: "bg-amber-500", 3: "bg-emerald-500", 4: "bg-sky-500" };
const STATE_LABELS: Record<0 | 1 | 2 | 3, string> = { 0: "New", 1: "Learning", 2: "Review", 3: "Relearning" };
const HEAT_CLASS: Record<HeatBucket, string> = {
  0: "bg-heat-0",
  1: "bg-heat-1",
  2: "bg-heat-2",
  3: "bg-heat-3",
  4: "bg-heat-4",
};
const ROW_LABELS = ["Mon", "", "Wed", "", "Fri", "", "Sun"];

/** A labelled row around the shared `Bar`: name on the left, value on the right. */
function LabelledBar({
  label,
  value,
  max,
  color,
  display,
  valueText,
}: {
  label: string;
  value: number;
  max: number;
  color: string;
  display: string;
  valueText?: string;
}) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="w-24 truncate text-zinc-300" title={label}>
        {label}
      </span>
      <Bar value={value} max={max} label={label} valueText={valueText ?? display} className="h-2.5 flex-1" fillClassName={color} />
      <span className="w-14 text-right tabular-nums text-zinc-400">{display}</span>
    </div>
  );
}

function Card({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-zinc-800 bg-zinc-900 p-4 ${className}`}>
      <h2 className="text-sm font-medium text-zinc-300">{title}</h2>
      {children}
    </section>
  );
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function shortDate(dayISO: string): string {
  const [, m, d] = dayISO.split("-").map(Number);
  return `${d}/${m}`;
}

function ReviewHeatmap({ heatmap }: { heatmap: Heatmap }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <div className="inline-flex gap-2">
        <div className="grid grid-rows-7 gap-1 text-[10px] leading-none text-zinc-500" aria-hidden="true">
          {ROW_LABELS.map((l, i) => (
            <span key={i} className="flex h-3.5 items-center sm:h-4">
              {l}
            </span>
          ))}
        </div>
        <div
          role="group"
          aria-label={`Reviews per day, last ${HEATMAP_WEEKS} weeks`}
          className="grid grid-flow-col grid-rows-7 gap-1"
        >
          {heatmap.weeks.flat().map((c) => {
            const text = c.future ? `${c.dayISO}: upcoming` : `${c.dayISO}: ${plural(c.count, "review")}`;
            return (
              <div
                key={c.dayISO}
                role="img"
                title={text}
                aria-label={text}
                className={`h-3.5 w-3.5 rounded-sm sm:h-4 sm:w-4 ${c.future ? "border border-dashed border-zinc-800" : HEAT_CLASS[c.bucket]}`}
              />
            );
          })}
        </div>
      </div>
      <div className="mt-2 flex items-center justify-end gap-1 text-[10px] text-zinc-500" aria-hidden="true">
        <span className="mr-1">Less</span>
        {([0, 1, 2, 3, 4] as const).map((b) => (
          <span key={b} className={`h-3 w-3 rounded-sm ${HEAT_CLASS[b]}`} />
        ))}
        <span className="ml-1">More</span>
      </div>
    </div>
  );
}

export default async function StatsPage() {
  const s = await loadStats();
  const maxRating = Math.max(1, ...Object.values(s.ratings));
  const maxState = Math.max(1, ...Object.values(s.states));
  const maxForecast = Math.max(1, ...s.forecast.map((d) => d.due));
  const forecastTotal = s.forecast.reduce((a, d) => a + d.due, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">Stats</h1>
        <span className="text-sm text-zinc-400">
          {s.totalReviews} reviews · {s.xp} XP · {formatDuration(s.totalTimeMs)} studied
        </span>
      </div>

      <Card title={`Activity (last ${HEATMAP_WEEKS} weeks)`}>
        <p className="mt-1 text-xs text-zinc-500">
          {plural(s.heatmap.total, "review")} on {plural(s.heatmap.activeDays, "day")} ·{" "}
          {formatDuration(s.windowTimeMs)} spent · busiest day {s.heatmap.max}
        </p>
        <ReviewHeatmap heatmap={s.heatmap} />
      </Card>

      <Card title="Forecast (due cards, next 14 days)">
        <p className="mt-1 text-xs text-zinc-500">
          {forecastTotal} due · today includes overdue cards
        </p>
        <div className="mt-4 flex h-32 items-end gap-1" role="list" aria-label="Due cards per day">
          {s.forecast.map((d, i) => {
            const label = `${i === 0 ? "Today" : d.dayISO}: ${d.due} due`;
            return (
              <div key={d.dayISO} role="listitem" className="group flex h-full flex-1 flex-col items-center justify-end" title={label}>
                <span className="sr-only">{label}</span>
                <span className="mb-0.5 text-[10px] tabular-nums text-zinc-500" aria-hidden="true">
                  {d.due > 0 ? d.due : ""}
                </span>
                <div
                  className="w-full rounded-t bg-sky-500/80 group-hover:bg-sky-400"
                  style={{ height: `${Math.max(d.due > 0 ? 4 : 0, Math.round((d.due / maxForecast) * 85))}%` }}
                />
              </div>
            );
          })}
        </div>
        <div className="mt-1 flex justify-between text-xs text-zinc-500" aria-hidden="true">
          <span>Today</span>
          <span>{s.forecast.length > 0 ? shortDate(s.forecast[s.forecast.length - 1].dayISO) : ""}</span>
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Mature cards per track" className="space-y-2">
          <p className="text-xs text-zinc-500">Interval of 21 days or more</p>
          {s.tracks.length === 0 ? <p className="text-sm text-zinc-500">No cards yet.</p> : null}
          {s.tracks.map((t) => (
            <LabelledBar key={t.slug} label={t.title} value={t.pct} max={100} color="bg-emerald-500" display={`${t.pct}%`} valueText={`${t.pct}% mature`} />
          ))}
        </Card>

        <Card title={`Average grade by weekday (last ${HEATMAP_WEEKS} weeks)`} className="space-y-2">
          <p className="text-xs text-zinc-500">1 = Again … 4 = Easy</p>
          {s.weekdays.map((w) => (
            <div key={w.weekday} title={`${w.label}: ${plural(w.reviews, "review")}`}>
              <LabelledBar
                label={w.label}
                value={w.avg === null ? 0 : w.avg - 1}
                max={3}
                color="bg-emerald-500"
                display={w.avg === null ? "–" : w.avg.toFixed(2)}
                valueText={w.avg === null ? "no reviews" : `average grade ${w.avg.toFixed(2)} of 4`}
              />
            </div>
          ))}
        </Card>

        <Card title="Rating distribution" className="space-y-2">
          {([1, 2, 3, 4] as const).map((r) => (
            <LabelledBar key={r} label={RATING_LABELS[r]} value={s.ratings[r]} max={maxRating} color={RATING_COLORS[r]} display={String(s.ratings[r])} />
          ))}
        </Card>

        <Card title="Cards by FSRS state" className="space-y-2">
          {([0, 1, 2, 3] as const).map((st) => (
            <LabelledBar key={st} label={STATE_LABELS[st]} value={s.states[st]} max={maxState} color="bg-sky-500" display={String(s.states[st])} />
          ))}
        </Card>
      </div>
    </div>
  );
}
