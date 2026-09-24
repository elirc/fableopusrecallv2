import { and, arrayContains, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import {
  cardFlags,
  cards,
  cardStates,
  lessons,
  modules,
  reviewLogs,
  tracks,
  type CardFlag,
  type CardPayload,
  type CardState,
  type CardStatus,
  type CardType,
  type ReviewLog,
} from "@/db/schema";
import { PAGE_SIZE, likePattern, pageOffset, type CardFilters } from "@/lib/cards/filters";

export type CardListRow = {
  id: number;
  type: CardType;
  prompt: string;
  status: CardStatus;
  difficulty: number;
  trackTitle: string;
  moduleTitle: string;
  lessonTitle: string;
  state: number | null;
  due: Date | null;
  reviewCount: number;
  againCount: number;
  openFlags: number;
};

export type CardList = {
  rows: CardListRow[];
  total: number;
  trackOptions: { slug: string; title: string }[];
  tagOptions: string[];
};

const openFlagCount = sql<number>`(select count(*) from ${cardFlags} where ${cardFlags.cardId} = ${cards.id} and ${cardFlags.resolvedAt} is null)`.mapWith(Number);

function whereFor(f: CardFilters): SQL | undefined {
  const conditions: (SQL | undefined)[] = [];
  const pattern = likePattern(f.q);
  if (pattern) conditions.push(or(ilike(cards.prompt, pattern), ilike(cards.answer, pattern)));
  if (f.track) conditions.push(eq(tracks.slug, f.track));
  if (f.type) conditions.push(eq(cards.type, f.type));
  if (f.status) conditions.push(eq(cards.status, f.status));
  if (f.tag) conditions.push(arrayContains(cards.tags, [f.tag]));
  if (f.flagged) conditions.push(sql`${openFlagCount} > 0`);
  return conditions.length > 0 ? and(...conditions) : undefined;
}

export async function listCards(filters: CardFilters): Promise<CardList> {
  const db = getDb();
  const where = whereFor(filters);

  const rowsQuery = db
    .select({
      id: cards.id,
      type: cards.type,
      prompt: cards.prompt,
      status: cards.status,
      difficulty: cards.difficulty,
      trackTitle: tracks.title,
      moduleTitle: modules.title,
      lessonTitle: lessons.title,
      state: cardStates.state,
      due: cardStates.due,
      reviewCount: sql<number>`(select count(*) from ${reviewLogs} where ${reviewLogs.cardId} = ${cards.id})`.mapWith(Number),
      againCount:
        sql<number>`(select count(*) from ${reviewLogs} where ${reviewLogs.cardId} = ${cards.id} and ${reviewLogs.rating} = 1)`.mapWith(
          Number,
        ),
      openFlags: openFlagCount,
    })
    .from(cards)
    .innerJoin(lessons, eq(lessons.id, cards.lessonId))
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .innerJoin(tracks, eq(tracks.id, modules.trackId))
    .leftJoin(cardStates, eq(cardStates.cardId, cards.id))
    .where(where)
    .orderBy(asc(tracks.sortOrder), asc(tracks.id), asc(modules.sortOrder), asc(modules.id), asc(lessons.sortOrder), asc(lessons.id), asc(cards.id))
    .limit(PAGE_SIZE)
    .offset(pageOffset(filters.page));

  const countQuery = db
    .select({ total: sql<number>`count(*)`.mapWith(Number) })
    .from(cards)
    .innerJoin(lessons, eq(lessons.id, cards.lessonId))
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .innerJoin(tracks, eq(tracks.id, modules.trackId))
    .where(where);

  const trackQuery = db.select({ slug: tracks.slug, title: tracks.title }).from(tracks).orderBy(asc(tracks.sortOrder), asc(tracks.id));
  const tagQuery = db
    .selectDistinct({ tag: sql<string>`unnest(${cards.tags})`.as("tag") })
    .from(cards)
    .orderBy(sql`1`);

  const [rows, [count], trackOptions, tags] = await db.batch([rowsQuery, countQuery, trackQuery, tagQuery]);
  return { rows, total: count?.total ?? 0, trackOptions, tagOptions: tags.map((t) => t.tag) };
}

export type CardDetail = {
  card: {
    id: number;
    lessonId: number;
    type: CardType;
    prompt: string;
    answer: string;
    explanation: string;
    payload: CardPayload;
    tags: string[];
    difficulty: number;
    status: CardStatus;
    generatorModel: string;
    reviewerModel: string | null;
    reviewScore: number | null;
    createdAt: Date;
    updatedAt: Date;
  };
  trackTitle: string;
  trackSlug: string;
  moduleTitle: string;
  lessonTitle: string;
  state: CardState | null;
  logs: ReviewLog[];
  reviewCount: number;
  againCount: number;
  flags: CardFlag[];
};

export const HISTORY_LIMIT = 20;

export async function loadCardDetail(cardId: number): Promise<CardDetail | null> {
  const db = getDb();
  const [rows, logs, totals, flags] = await db.batch([
    db
      .select({
        card: cards,
        trackTitle: tracks.title,
        trackSlug: tracks.slug,
        moduleTitle: modules.title,
        lessonTitle: lessons.title,
        state: cardStates,
      })
      .from(cards)
      .innerJoin(lessons, eq(lessons.id, cards.lessonId))
      .innerJoin(modules, eq(modules.id, lessons.moduleId))
      .innerJoin(tracks, eq(tracks.id, modules.trackId))
      .leftJoin(cardStates, eq(cardStates.cardId, cards.id))
      .where(eq(cards.id, cardId)),
    db
      .select()
      .from(reviewLogs)
      .where(eq(reviewLogs.cardId, cardId))
      .orderBy(desc(reviewLogs.review), desc(reviewLogs.id))
      .limit(HISTORY_LIMIT),
    db
      .select({
        reviewCount: sql<number>`count(*)`.mapWith(Number),
        againCount: sql<number>`count(*) filter (where ${reviewLogs.rating} = 1)`.mapWith(Number),
      })
      .from(reviewLogs)
      .where(eq(reviewLogs.cardId, cardId)),
    db
      .select()
      .from(cardFlags)
      .where(eq(cardFlags.cardId, cardId))
      .orderBy(sql`${cardFlags.resolvedAt} is not null`, desc(cardFlags.createdAt)),
  ]);

  const row = rows[0];
  if (!row) return null;
  const c = row.card;
  const card: CardDetail["card"] = {
    id: c.id,
    lessonId: c.lessonId,
    type: c.type,
    prompt: c.prompt,
    answer: c.answer,
    explanation: c.explanation,
    payload: c.payload,
    tags: c.tags,
    difficulty: c.difficulty,
    status: c.status,
    generatorModel: c.generatorModel,
    reviewerModel: c.reviewerModel,
    reviewScore: c.reviewScore,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };

  return {
    card,
    trackTitle: row.trackTitle,
    trackSlug: row.trackSlug,
    moduleTitle: row.moduleTitle,
    lessonTitle: row.lessonTitle,
    state: row.state,
    logs,
    reviewCount: totals[0]?.reviewCount ?? 0,
    againCount: totals[0]?.againCount ?? 0,
    flags,
  };
}

