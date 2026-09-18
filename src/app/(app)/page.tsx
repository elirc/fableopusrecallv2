import Link from "next/link";
import { loadDashboard } from "@/lib/queries/dashboard";

export const dynamic = "force-dynamic";

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
      <div className="text-xs uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
      {hint ? <div className="mt-0.5 text-xs text-zinc-500">{hint}</div> : null}
    </div>
  );
}

function Bar({ value, max, className }: { value: number; max: number; className: string }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded bg-zinc-800">
      <div className={`h-full ${className}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export default async function DashboardPage() {
  const d = await loadDashboard();
  const pct = d.level.needed > 0 ? Math.round((d.level.into / d.level.needed) * 100) : 0;

  if (d.totalCards === 0) {
    return (
      <div className="rounded-lg border border-dashed border-zinc-700 p-8 text-center">
        <h1 className="text-lg font-semibold">No cards yet</h1>
        <p className="mt-2 text-sm text-zinc-400">
          Run <code className="rounded bg-zinc-800 px-1.5 py-0.5">pnpm db:migrate</code> and then{" "}
          <code className="rounded bg-zinc-800 px-1.5 py-0.5">pnpm seed</code> to load the seed content.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <Link
          href="/review"
          className="rounded-md bg-emerald-600 px-4 py-2 font-medium text-white hover:bg-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-400"
        >
          Start review
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Due" value={d.dueCount} />
        <Stat label="New today" value={d.newAvailableToday} hint="available to introduce" />
        <Stat label="Streak" value={`${d.currentStreak}d`} hint={`longest ${d.longestStreak}d`} />
        <Stat label="Level" value={d.level.level} hint={`${d.xp} XP total`} />
      </div>

      <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <div className="flex items-center justify-between text-sm">
          <span className="text-zinc-300">Level {d.level.level}</span>
          <span className="text-zinc-500">
            {d.level.into} / {d.level.needed} XP to level {d.level.level + 1}
          </span>
        </div>
        <div className="mt-2">
          <Bar value={d.level.into} max={d.level.needed} className="bg-emerald-500" />
        </div>
        <div className="mt-1 text-right text-xs text-zinc-500">{pct}%</div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Tracks</h2>
        {d.tracks.map((t) => {
          const seenPct = t.total > 0 ? Math.round((t.seen / t.total) * 100) : 0;
          const maturePct = t.total > 0 ? Math.round((t.mature / t.total) * 100) : 0;
          return (
            <div key={t.id} className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{t.title}</span>
                <span className="text-xs text-zinc-500">
                  {t.seen} / {t.total} seen ({seenPct}%) · {maturePct}% mature
                </span>
              </div>
              <div className="mt-2 space-y-1.5">
                <Bar value={t.seen} max={t.total} className="bg-sky-500" />
                <Bar value={t.mature} max={t.total} className="bg-emerald-500" />
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
