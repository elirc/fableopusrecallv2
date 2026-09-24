import { sql } from "drizzle-orm";
import {
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const cardTypeEnum = pgEnum("card_type", ["basic", "mcq", "cloze"]);
export const cardStatusEnum = pgEnum("card_status", ["active", "flagged", "retired"]);
export const flagReasonEnum = pgEnum("flag_reason", ["wrong", "unclear", "too_easy", "duplicate"]);

export type CardType = (typeof cardTypeEnum.enumValues)[number];
export type CardStatus = (typeof cardStatusEnum.enumValues)[number];
export type FlagReason = (typeof flagReasonEnum.enumValues)[number];

export type CardPayload = {
  choices?: string[];
  answerIndex?: number;
  code?: string;
  language?: string;
};

export const tracks = pgTable("tracks", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const modules = pgTable(
  "modules",
  {
    id: serial("id").primaryKey(),
    trackId: integer("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("modules_track_slug_uq").on(t.trackId, t.slug)],
);

export const lessons = pgTable(
  "lessons",
  {
    id: serial("id").primaryKey(),
    moduleId: integer("module_id")
      .notNull()
      .references(() => modules.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("lessons_module_slug_uq").on(t.moduleId, t.slug)],
);

export const cards = pgTable(
  "cards",
  {
    id: serial("id").primaryKey(),
    lessonId: integer("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    type: cardTypeEnum("type").notNull(),
    prompt: text("prompt").notNull(),
    answer: text("answer").notNull(),
    explanation: text("explanation").notNull(),
    payload: jsonb("payload").$type<CardPayload>().notNull().default({}),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    difficulty: integer("difficulty").notNull().default(1),
    generatorModel: text("generator_model").notNull().default("human-seed"),
    reviewerModel: text("reviewer_model"),
    reviewScore: integer("review_score"),
    status: cardStatusEnum("status").notNull().default("active"),
    promptHash: text("prompt_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cards_lesson_prompt_hash_uq").on(t.lessonId, t.promptHash),
    index("cards_lesson_id_idx").on(t.lessonId),
    index("cards_status_idx").on(t.status),
    index("cards_prompt_hash_idx").on(t.promptHash),
    // Content difficulty (1-3), not the FSRS difficulty in card_states.
    check("cards_difficulty_range", sql`${t.difficulty} BETWEEN 1 AND 3`),
  ],
);

// Exactly the ts-fsrs `Card` shape, 1:1 with cards. Kept separate so content can be
// curated/replaced without touching learning state (PLAN-M1 CHALLENGE 1).
export const cardStates = pgTable(
  "card_states",
  {
    cardId: integer("card_id")
      .primaryKey()
      .references(() => cards.id, { onDelete: "cascade" }),
    due: timestamp("due", { withTimezone: true }).notNull(),
    // double precision: ts-fsrs works to 8 decimals; float4 kept ~7 significant digits (F10).
    stability: doublePrecision("stability").notNull().default(0),
    difficulty: doublePrecision("difficulty").notNull().default(0),
    elapsedDays: integer("elapsed_days").notNull().default(0),
    scheduledDays: integer("scheduled_days").notNull().default(0),
    reps: integer("reps").notNull().default(0),
    lapses: integer("lapses").notNull().default(0),
    state: integer("state").notNull().default(0),
    lastReview: timestamp("last_review", { withTimezone: true }),
  },
  (t) => [
    index("card_states_state_due_idx").on(t.state, t.due),
    check("card_states_state_range", sql`${t.state} BETWEEN 0 AND 3`),
  ],
);

// ts-fsrs `ReviewLog` shape + our extras; enough for FSRS.reschedule / optimisation.
export const reviewLogs = pgTable(
  "review_logs",
  {
    id: serial("id").primaryKey(),
    cardId: integer("card_id")
      .notNull()
      .references(() => cards.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    state: integer("state").notNull(),
    due: timestamp("due", { withTimezone: true }).notNull(),
    stability: doublePrecision("stability").notNull(),
    difficulty: doublePrecision("difficulty").notNull(),
    elapsedDays: integer("elapsed_days").notNull(),
    lastElapsedDays: integer("last_elapsed_days").notNull(),
    scheduledDays: integer("scheduled_days").notNull(),
    review: timestamp("review", { withTimezone: true }).notNull(),
    durationMs: integer("duration_ms"),
    xpEarned: integer("xp_earned").notNull().default(0),
  },
  (t) => [
    index("review_logs_card_id_idx").on(t.cardId),
    index("review_logs_review_idx").on(t.review),
    check("review_logs_rating_range", sql`${t.rating} BETWEEN 1 AND 4`),
    check("review_logs_state_range", sql`${t.state} BETWEEN 0 AND 3`),
  ],
);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});

// Single row (id = 1).
export const userStats = pgTable(
  "user_stats",
  {
    id: integer("id").primaryKey().default(1),
    xp: integer("xp").notNull().default(0),
    currentStreak: integer("current_streak").notNull().default(0),
    longestStreak: integer("longest_streak").notNull().default(0),
    lastActivityDate: date("last_activity_date", { mode: "string" }),
    freezeWeek: text("freeze_week"),
  },
  (t) => [check("user_stats_singleton", sql`${t.id} = 1`)],
);

export const cardFlags = pgTable(
  "card_flags",
  {
    id: serial("id").primaryKey(),
    cardId: integer("card_id")
      .notNull()
      .references(() => cards.id, { onDelete: "cascade" }),
    reason: flagReasonEnum("reason").notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  // At most one open flag per (card, reason); flagCard can use onConflictDoNothing on it.
  (t) => [
    uniqueIndex("card_flags_open_card_reason_uq")
      .on(t.cardId, t.reason)
      .where(sql`${t.resolvedAt} IS NULL`),
  ],
);

export type Track = typeof tracks.$inferSelect;
export type Module = typeof modules.$inferSelect;
export type Lesson = typeof lessons.$inferSelect;
export type Card = typeof cards.$inferSelect;
export type NewCard = typeof cards.$inferInsert;
export type CardState = typeof cardStates.$inferSelect;
export type ReviewLog = typeof reviewLogs.$inferSelect;
export type NewReviewLog = typeof reviewLogs.$inferInsert;
export type UserStats = typeof userStats.$inferSelect;
export type CardFlag = typeof cardFlags.$inferSelect;
