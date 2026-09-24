import Link from "next/link";
import { Bar } from "@/components/ui/Bar";
import { loadTracks } from "@/lib/queries/tracks";

const studyLink = "rounded border border-zinc-700 px-1.5 py-0.5 text-xs text-emerald-400 hover:bg-zinc-800";

export const dynamic = "force-dynamic";

export default async function TracksPage() {
  const tracks = await loadTracks();

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Tracks</h1>
      {tracks.length === 0 ? (
        <p className="text-sm text-zinc-400">
          No tracks loaded. Run <code className="rounded bg-zinc-800 px-1.5 py-0.5">pnpm seed</code>.
        </p>
      ) : null}
      {tracks.map((track) => (
        <section key={track.id} className="rounded-lg border border-zinc-800 bg-zinc-900">
          <header className="border-b border-zinc-800 px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold">{track.title}</h2>
              <span className="flex items-center gap-3 text-xs text-zinc-500">
                {track.seen} / {track.total} seen
                <Link href={`/review?${new URLSearchParams({ track: track.slug })}`} className={studyLink}>
                  Study
                </Link>
              </span>
            </div>
            {track.description ? <p className="mt-1 text-sm text-zinc-400">{track.description}</p> : null}
          </header>
          <div className="divide-y divide-zinc-800">
            {track.modules.map((mod) => (
              <div key={mod.id} className="px-4 py-3">
                <h3 className="text-sm font-medium text-zinc-200">{mod.title}</h3>
                <ul className="mt-2 space-y-1">
                  {mod.lessons.map((lesson) => (
                    <li key={lesson.id} className="flex items-center justify-between gap-3 text-sm">
                      <span className="text-zinc-300">{lesson.title}</span>
                      <div className="flex items-center gap-2 text-xs text-zinc-500">
                        <Bar
                          value={lesson.seen}
                          max={lesson.total}
                          label={`${lesson.title}: cards seen`}
                          valueText={`${lesson.seen} of ${lesson.total} seen`}
                          className="h-1.5 w-20"
                          fillClassName="bg-sky-500"
                        />
                        {lesson.seen} / {lesson.total}
                        <Link
                          href={`/review?${new URLSearchParams({ track: track.slug, lesson: lesson.slug })}`}
                          className={studyLink}
                        >
                          Study
                        </Link>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
