import Link from "next/link";
import { STATUS_CLASS, TYPE_BADGE } from "@/components/cards/badges";
import {
  CARD_STATUSES,
  CARD_TYPES,
  PAGE_SIZE,
  STATE_LABELS,
  cardFiltersToQuery,
  parseCardFilters,
  totalPages,
  type RawSearchParams,
} from "@/lib/cards/filters";
import { listCards } from "@/lib/queries/cards";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const select = "rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-emerald-500";

function truncate(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

export default async function CardsPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const filters = parseCardFilters(await searchParams);
  const [list, settings] = await Promise.all([listCards(filters), getSettings()]);
  const pages = totalPages(list.total);
  const now = new Date();
  const dueFormat = new Intl.DateTimeFormat("en-GB", { timeZone: settings.timezone, day: "numeric", month: "short", year: "2-digit" });
  const firstShown = list.total === 0 ? 0 : (filters.page - 1) * PAGE_SIZE + 1;
  const lastShown = (filters.page - 1) * PAGE_SIZE + list.rows.length;
  const filtered = cardFiltersToQuery({ ...filters, page: 1 }) !== "";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">Cards</h1>
        <span className="text-sm text-zinc-400">
          {list.total === 0 ? "No cards" : `${firstShown}–${lastShown} of ${list.total}`}
        </span>
      </div>

      <form method="get" action="/cards" className="grid gap-2 rounded-lg border border-zinc-800 bg-zinc-900 p-3 sm:grid-cols-6">
        <input
          type="search"
          name="q"
          defaultValue={filters.q}
          placeholder="Search prompt or answer…"
          aria-label="Search prompt or answer"
          className={`${select} sm:col-span-6`}
        />
        <select name="track" defaultValue={filters.track ?? ""} aria-label="Track" className={`${select} sm:col-span-2`}>
          <option value="">All tracks</option>
          {list.trackOptions.map((t) => (
            <option key={t.slug} value={t.slug}>
              {t.title}
            </option>
          ))}
        </select>
        <select name="type" defaultValue={filters.type ?? ""} aria-label="Type" className={select}>
          <option value="">All types</option>
          {CARD_TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_BADGE[t].label}
            </option>
          ))}
        </select>
        <select name="status" defaultValue={filters.status ?? ""} aria-label="Status" className={select}>
          <option value="">Any status</option>
          {CARD_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <input name="tag" defaultValue={filters.tag ?? ""} list="card-tags" placeholder="Tag" aria-label="Tag" className={select} />
        <datalist id="card-tags">
          {list.tagOptions.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <label className="flex items-center gap-2 text-sm text-zinc-300">
          <input type="checkbox" name="flagged" value="1" defaultChecked={filters.flagged} className="accent-amber-500" />
          Open flags
        </label>
        <div className="flex items-center gap-2 sm:col-span-5 sm:justify-end">
          {filtered ? (
            <Link href="/cards" className="text-sm text-zinc-400 hover:text-zinc-100">
              Clear
            </Link>
          ) : null}
          <button
            type="submit"
            className="rounded-md bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-900 hover:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            Apply
          </button>
        </div>
      </form>

      {list.rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-400">
          {filtered ? "No cards match these filters." : "No cards loaded yet. Run pnpm seed."}
        </p>
      ) : (
        <ul className="divide-y divide-zinc-800 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900">
          {list.rows.map((row) => {
            const againRate = row.reviewCount > 0 ? Math.round((row.againCount / row.reviewCount) * 100) : null;
            const overdue = row.due !== null && row.state !== 0 && row.due <= now;
            return (
              <li key={row.id}>
                <Link
                  href={`/cards/${row.id}`}
                  className="block space-y-1.5 px-4 py-3 hover:bg-zinc-800/50 focus:bg-zinc-800/50 focus:outline-none"
                >
                  <div className="flex items-start gap-2">
                    <span className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-xs ${TYPE_BADGE[row.type].className}`}>
                      {TYPE_BADGE[row.type].label}
                    </span>
                    <span className="min-w-0 flex-1 text-sm text-zinc-100">{truncate(row.prompt, 140)}</span>
                    {row.openFlags > 0 ? (
                      <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-300">
                        {row.openFlags} flag{row.openFlags === 1 ? "" : "s"}
                      </span>
                    ) : null}
                  </div>
                  <div className="truncate text-xs text-zinc-500">
                    {row.trackTitle} › {row.moduleTitle} › {row.lessonTitle}
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-400">
                    <span className={STATUS_CLASS[row.status]}>{row.status}</span>
                    <span>difficulty {row.difficulty}</span>
                    <span>{row.state === null ? "no state" : STATE_LABELS[row.state] ?? `state ${row.state}`}</span>
                    {row.due && row.state !== 0 ? (
                      <span className={overdue ? "text-amber-400" : undefined}>due {dueFormat.format(row.due)}</span>
                    ) : null}
                    <span>
                      {row.reviewCount} review{row.reviewCount === 1 ? "" : "s"}
                    </span>
                    {againRate !== null ? (
                      <span className={againRate >= 30 ? "text-red-400" : undefined}>{againRate}% again</span>
                    ) : null}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center justify-between text-sm">
          {filters.page > 1 ? (
            <Link href={`/cards${cardFiltersToQuery(filters, { page: filters.page - 1 })}`} className="text-emerald-400 hover:underline">
              ← Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-zinc-500">
            Page {filters.page} of {pages}
          </span>
          {filters.page < pages ? (
            <Link href={`/cards${cardFiltersToQuery(filters, { page: filters.page + 1 })}`} className="text-emerald-400 hover:underline">
              Next →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}
