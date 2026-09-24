import { asc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { cards, cardStates, lessons, modules, tracks } from "@/db/schema";
import { State } from "@/lib/fsrs";
import { activeCardsOfLesson, countActiveWithState } from "@/lib/queries/predicates";

export type LessonSummary = { id: number; title: string; slug: string; total: number; seen: number };
export type ModuleSummary = { id: number; title: string; slug: string; lessons: LessonSummary[] };
export type TrackSummary = {
  id: number;
  title: string;
  slug: string;
  description: string;
  modules: ModuleSummary[];
  total: number;
  seen: number;
};

export async function loadTracks(): Promise<TrackSummary[]> {
  const db = getDb();
  const rows = await db
    .select({
      trackId: tracks.id,
      trackTitle: tracks.title,
      trackSlug: tracks.slug,
      trackDescription: tracks.description,
      moduleId: modules.id,
      moduleTitle: modules.title,
      moduleSlug: modules.slug,
      lessonId: lessons.id,
      lessonTitle: lessons.title,
      lessonSlug: lessons.slug,
      total: countActiveWithState(),
      seen: sql<number>`count(${cards.id}) filter (where ${cardStates.state} <> ${State.New})`.mapWith(Number),
    })
    .from(tracks)
    .leftJoin(modules, eq(modules.trackId, tracks.id))
    .leftJoin(lessons, eq(lessons.moduleId, modules.id))
    .leftJoin(cards, activeCardsOfLesson())
    .leftJoin(cardStates, eq(cardStates.cardId, cards.id))
    .groupBy(tracks.id, modules.id, lessons.id)
    .orderBy(asc(tracks.sortOrder), asc(tracks.id), asc(modules.sortOrder), asc(modules.id), asc(lessons.sortOrder), asc(lessons.id));

  const result: TrackSummary[] = [];
  const trackById = new Map<number, TrackSummary>();
  const moduleById = new Map<number, ModuleSummary>();
  for (const r of rows) {
    let track = trackById.get(r.trackId);
    if (!track) {
      track = { id: r.trackId, title: r.trackTitle, slug: r.trackSlug, description: r.trackDescription, modules: [], total: 0, seen: 0 };
      trackById.set(track.id, track);
      result.push(track);
    }
    if (r.moduleId === null || r.moduleTitle === null || r.moduleSlug === null) continue;
    let mod = moduleById.get(r.moduleId);
    if (!mod) {
      mod = { id: r.moduleId, title: r.moduleTitle, slug: r.moduleSlug, lessons: [] };
      moduleById.set(mod.id, mod);
      track.modules.push(mod);
    }
    if (r.lessonId === null || r.lessonTitle === null || r.lessonSlug === null) continue;
    mod.lessons.push({ id: r.lessonId, title: r.lessonTitle, slug: r.lessonSlug, total: r.total, seen: r.seen });
    track.total += r.total;
    track.seen += r.seen;
  }
  return result;
}
