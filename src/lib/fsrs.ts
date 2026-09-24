import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating as FsrsRating,
  State,
  type Card as FsrsCard,
  type FSRS,
  type Grade,
  type RecordLogItem,
} from "ts-fsrs";
import type { Rating } from "@/lib/xp";

export { State };

/** Mirrors `card_states` (drizzle select shape) so this module stays free of DB imports. */
export type CardStateRow = {
  cardId: number;
  due: Date;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: number;
  lastReview: Date | null;
};

/** Matches `review_logs` insert minus xp/duration, which the caller adds. */
export type ReviewLogRow = {
  cardId: number;
  rating: number;
  state: number;
  due: Date;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  lastElapsedDays: number;
  scheduledDays: number;
  review: Date;
};

export type SchedulePreview = Record<Rating, { due: Date; intervalLabel: string }>;

const RATINGS: readonly Rating[] = [1, 2, 3, 4];

const GRADE: Record<Rating, Grade> = {
  1: FsrsRating.Again,
  2: FsrsRating.Hard,
  3: FsrsRating.Good,
  4: FsrsRating.Easy,
};

/** Default cap on any scheduled interval; also the default of the `maximumIntervalDays` setting. */
export const DEFAULT_MAXIMUM_INTERVAL_DAYS = 365;

/** Scheduler inputs. `Settings` satisfies this, so `createScheduler(await getSettings())` works. */
export type SchedulerOptions = { desiredRetention: number; maximumIntervalDays?: number };

export type { FSRS as Scheduler };

/**
 * Build one scheduler per request and pass it to `previewSchedule` / `gradeState`. The
 * instance holds no per-card state (fuzz is off), so reusing it across cards is safe and
 * avoids re-deriving the parameters for every card.
 */
export function createScheduler({ desiredRetention, maximumIntervalDays }: SchedulerOptions): FSRS {
  // Fuzz off so previews shown on the grade buttons match what grading actually schedules.
  return fsrs(
    generatorParameters({
      request_retention: desiredRetention,
      maximum_interval: maximumIntervalDays ?? DEFAULT_MAXIMUM_INTERVAL_DAYS,
      enable_fuzz: false,
    }),
  );
}

function isScheduler(value: unknown): value is FSRS {
  return typeof (value as FSRS | null)?.repeat === "function";
}

function toScheduler(retention: number | SchedulerOptions): FSRS {
  return createScheduler(typeof retention === "number" ? { desiredRetention: retention } : retention);
}

export function rowToFsrsCard(row: CardStateRow): FsrsCard {
  return {
    due: new Date(row.due),
    stability: row.stability,
    difficulty: row.difficulty,
    elapsed_days: row.elapsedDays,
    scheduled_days: row.scheduledDays,
    reps: row.reps,
    lapses: row.lapses,
    state: row.state as State,
    last_review: row.lastReview ? new Date(row.lastReview) : undefined,
  };
}

export function fsrsCardToRow(card: FsrsCard, cardId: number): CardStateRow {
  return {
    cardId,
    due: card.due,
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: card.elapsed_days,
    scheduledDays: card.scheduled_days,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    lastReview: card.last_review ?? null,
  };
}

export function emptyStateRow(cardId: number, now: Date): CardStateRow {
  return fsrsCardToRow(createEmptyCard(now), cardId);
}

export function intervalLabel(from: Date, to: Date): string {
  const minutes = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));
  if (minutes < 10) return "<10m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.round(days / 365)}y`;
}

/**
 * Due date and label for each grade. Preferred: `previewSchedule(scheduler, row, now)` with
 * one `createScheduler(...)` per request. The legacy `(row, now, retention)` form builds a
 * scheduler per call and is kept for existing callers.
 */
export function previewSchedule(scheduler: FSRS, row: CardStateRow, now: Date): SchedulePreview;
export function previewSchedule(row: CardStateRow, now: Date, retention: number | SchedulerOptions): SchedulePreview;
export function previewSchedule(
  a: FSRS | CardStateRow,
  b: CardStateRow | Date,
  c: Date | number | SchedulerOptions,
): SchedulePreview {
  const [scheduler, row, now] = isScheduler(a)
    ? [a, b as CardStateRow, c as Date]
    : [toScheduler(c as number | SchedulerOptions), a, b as Date];
  const log = scheduler.repeat(rowToFsrsCard(row), now);
  const preview = {} as SchedulePreview;
  for (const rating of RATINGS) {
    const due = log[GRADE[rating]].card.due;
    preview[rating] = { due, intervalLabel: intervalLabel(now, due) };
  }
  return preview;
}

export type GradeOutcome = { nextRow: CardStateRow; log: ReviewLogRow };

/**
 * Applies a grade. Preferred: `gradeState(scheduler, row, rating, now)`. The legacy
 * `(row, rating, now, retention)` form builds a scheduler per call.
 */
export function gradeState(scheduler: FSRS, row: CardStateRow, rating: Rating, now: Date): GradeOutcome;
export function gradeState(
  row: CardStateRow,
  rating: Rating,
  now: Date,
  retention: number | SchedulerOptions,
): GradeOutcome;
export function gradeState(
  a: FSRS | CardStateRow,
  b: CardStateRow | Rating,
  c: Rating | Date,
  d: Date | number | SchedulerOptions,
): GradeOutcome {
  const [scheduler, row, rating, now] = isScheduler(a)
    ? [a, b as CardStateRow, c as Rating, d as Date]
    : [toScheduler(d as number | SchedulerOptions), a, b as Rating, c as Date];
  const item: RecordLogItem = scheduler.next(rowToFsrsCard(row), now, GRADE[rating]);
  return {
    nextRow: fsrsCardToRow(item.card, row.cardId),
    log: {
      cardId: row.cardId,
      rating: item.log.rating,
      state: item.log.state,
      due: item.log.due,
      stability: item.log.stability,
      difficulty: item.log.difficulty,
      elapsedDays: item.log.elapsed_days,
      lastElapsedDays: item.log.last_elapsed_days,
      scheduledDays: item.log.scheduled_days,
      review: item.log.review,
    },
  };
}

/**
 * Undo a grade: ts-fsrs `rollback(card, log)` rebuilds the pre-review card from the post-review
 * card plus the persisted review log (pre-review state, stability, difficulty, last_elapsed_days,
 * scheduled_days, review time and `due`, which ts-fsrs fills with the previous `last_review`).
 * Caveat from ts-fsrs 4.6.1: for a card that was not New, the restored `due` is the review time
 * (the original due date is not in the log), so an undone review card is simply due now.
 */
export function rollbackState(current: CardStateRow, log: ReviewLogRow): CardStateRow {
  const scheduler = createScheduler({ desiredRetention: 0.9 }); // retention does not affect rollback
  const prev = scheduler.rollback(rowToFsrsCard(current), {
    rating: log.rating as Grade,
    state: log.state as State,
    due: new Date(log.due),
    stability: log.stability,
    difficulty: log.difficulty,
    elapsed_days: log.elapsedDays,
    last_elapsed_days: log.lastElapsedDays,
    scheduled_days: log.scheduledDays,
    review: new Date(log.review),
  });
  return fsrsCardToRow(prev, current.cardId);
}

/** Review-state card with stability >= 21 days counts as mature on the dashboard. */
export const MATURE_STABILITY_DAYS = 21;
