import Link from "next/link";
import { notFound } from "next/navigation";
import { CardStatusActions, ResolveFlagButton } from "@/components/cards/CardActions";
import { CardEditor } from "@/components/cards/CardEditor";
import { STATUS_CLASS, TYPE_BADGE } from "@/components/cards/badges";
import { CardBody } from "@/components/review/CardBody";
import { STATE_LABELS } from "@/lib/cards/filters";
import { intervalLabel } from "@/lib/fsrs";
import { mcqSeed } from "@/lib/mcq-shuffle";
import { HISTORY_LIMIT, loadCardDetail } from "@/lib/queries/cards";
import type { SessionCard } from "@/lib/session";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const RATING: Record<number, { label: string; className: string }> = {
  1: { label: "Again", className: "text-red-400" },
  2: { label: "Hard", className: "text-amber-400" },
  3: { label: "Good", className: "text-emerald-400" },
  4: { label: "Easy", className: "text-sky-400" },
};

const FLAG_LABEL: Record<string, string> = { wrong: "Wrong", unclear: "Unclear", too_easy: "Too easy", duplicate: "Duplicate" };

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-zinc-500">{label}</dt>
      <dd className="mt-0.5 text-sm tabular-nums text-zinc-200">{value}</dd>
    </div>
  );
}

export default async function CardDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  const [detail, settings] = await Promise.all([loadCardDetail(Number(id)), getSettings()]);
  if (!detail) notFound();

  const { card, state, logs, flags } = detail;
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: settings.timezone, dateStyle: "medium", timeStyle: "short" });
  const bodyCard: SessionCard["card"] = {
    id: card.id,
    type: card.type,
    prompt: card.prompt,
    answer: card.answer,
    explanation: card.explanation,
    payload: card.payload,
    tags: card.tags,
    difficulty: card.difficulty,
  };
  const openFlags = flags.filter((f) => f.resolvedAt === null);
  const resolvedCount = flags.length - openFlags.length;
  const againRate = detail.reviewCount > 0 ? Math.round((detail.againCount / detail.reviewCount) * 100) : null;
  const hasProgress = detail.reviewCount > 0 || (state !== null && state.state !== 0);

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link href="/cards" className="text-sm text-zinc-400 hover:text-zinc-100">
          ← All cards
        </Link>
        <div className="text-xs text-zinc-500">
          <Link href={`/cards?track=${encodeURIComponent(detail.trackSlug)}`} className="hover:text-zinc-200">
            {detail.trackTitle}
          </Link>{" "}
          › {detail.moduleTitle} › {detail.lessonTitle}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-zinc-500">#{card.id}</span>
          <span className={`rounded px-1.5 py-0.5 ${TYPE_BADGE[card.type].className}`}>{TYPE_BADGE[card.type].label}</span>
          <span className={STATUS_CLASS[card.status]}>{card.status}</span>
          <span className="text-zinc-400">difficulty {card.difficulty}</span>
          {card.tags.map((tag) => (
            <Link
              key={tag}
              href={`/cards?tag=${encodeURIComponent(tag)}`}
              className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300 hover:bg-zinc-700"
            >
              {tag}
            </Link>
          ))}
        </div>
      </div>

      <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-5">
        {/* Same seed as the review session (card.id * 1000 + reps), so choices appear in the order the next review shows them. */}
        <CardBody card={bodyCard} revealed readOnly shuffleSeed={mcqSeed(card.id, state?.reps ?? 0)} />
      </section>

      <section className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <h2 className="text-sm font-medium text-zinc-300">Curation</h2>
        <CardStatusActions cardId={card.id} status={card.status} hasProgress={hasProgress} />
        <details className="group rounded-md border border-zinc-800 bg-zinc-950/40">
          <summary className="cursor-pointer select-none px-3 py-2 text-sm text-zinc-300 hover:text-zinc-100">Edit card</summary>
          <div className="border-t border-zinc-800 p-3">
            <CardEditor key={card.updatedAt.toISOString()} card={bodyCard} />
          </div>
        </details>
        <p className="text-xs text-zinc-500">
          Source: {card.generatorModel}
          {card.reviewerModel ? ` · reviewed by ${card.reviewerModel}` : ""}
          {card.reviewScore !== null ? ` (score ${card.reviewScore})` : ""} · updated {fmt.format(card.updatedAt)}
        </p>
      </section>

      <section className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <h2 className="text-sm font-medium text-zinc-300">
          Flags{" "}
          <span className="text-zinc-500">
            ({openFlags.length} open{resolvedCount > 0 ? `, ${resolvedCount} resolved` : ""})
          </span>
        </h2>
        {openFlags.length === 0 ? (
          <p className="text-sm text-zinc-500">No open flags.</p>
        ) : (
          <ul className="space-y-2">
            {openFlags.map((flag) => (
              <li key={flag.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-zinc-800 p-3 text-sm">
                <div className="min-w-0 space-y-1">
                  <div>
                    <span className="font-medium text-amber-300">{FLAG_LABEL[flag.reason] ?? flag.reason}</span>
                    <span className="ml-2 text-xs text-zinc-500">{fmt.format(flag.createdAt)}</span>
                  </div>
                  {flag.note ? <p className="whitespace-pre-wrap text-zinc-300">{flag.note}</p> : null}
                </div>
                <ResolveFlagButton flagId={flag.id} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <h2 className="text-sm font-medium text-zinc-300">Scheduling</h2>
        {state === null ? (
          <p className="text-sm text-zinc-500">No scheduling state row for this card.</p>
        ) : (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="State" value={STATE_LABELS[state.state] ?? state.state} />
            <Stat
              label="Due"
              value={
                state.state === 0
                  ? "when introduced"
                  : state.due <= now
                    ? `now (${fmt.format(state.due)})`
                    : `in ${intervalLabel(now, state.due)}`
              }
            />
            <Stat label="Last review" value={state.lastReview ? fmt.format(state.lastReview) : "never"} />
            <Stat label="Interval" value={`${state.scheduledDays}d`} />
            <Stat label="Stability" value={state.stability.toFixed(2)} />
            <Stat label="FSRS difficulty" value={state.difficulty.toFixed(2)} />
            <Stat label="Reps / lapses" value={`${state.reps} / ${state.lapses}`} />
            <Stat label="Again rate" value={againRate === null ? "—" : `${againRate}% of ${detail.reviewCount}`} />
          </dl>
        )}
      </section>

      <section className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <h2 className="text-sm font-medium text-zinc-300">
          Review history{" "}
          <span className="text-zinc-500">
            ({detail.reviewCount > HISTORY_LIMIT ? `last ${HISTORY_LIMIT} of ${detail.reviewCount}` : detail.reviewCount})
          </span>
        </h2>
        {logs.length === 0 ? (
          <p className="text-sm text-zinc-500">Never reviewed.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="py-1.5 pr-3 font-normal">When</th>
                  <th className="py-1.5 pr-3 font-normal">Grade</th>
                  <th className="py-1.5 pr-3 font-normal">From state</th>
                  <th className="py-1.5 pr-3 font-normal">Prev. interval</th>
                  <th className="py-1.5 pr-3 font-normal">Time</th>
                  <th className="py-1.5 font-normal">XP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800 tabular-nums">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="whitespace-nowrap py-1.5 pr-3 text-zinc-300">{fmt.format(log.review)}</td>
                    <td className={`py-1.5 pr-3 ${RATING[log.rating]?.className ?? ""}`}>{RATING[log.rating]?.label ?? log.rating}</td>
                    <td className="py-1.5 pr-3 text-zinc-400">{STATE_LABELS[log.state] ?? log.state}</td>
                    <td className="py-1.5 pr-3 text-zinc-400">{log.scheduledDays}d</td>
                    <td className="py-1.5 pr-3 text-zinc-400">
                      {log.durationMs === null ? "—" : `${(log.durationMs / 1000).toFixed(1)}s`}
                    </td>
                    <td className="py-1.5 text-zinc-400">+{log.xpEarned}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
