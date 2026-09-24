ALTER TABLE "card_states" ALTER COLUMN "stability" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "card_states" ALTER COLUMN "difficulty" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "review_logs" ALTER COLUMN "stability" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "review_logs" ALTER COLUMN "difficulty" SET DATA TYPE double precision;--> statement-breakpoint
-- Hand-added: before the partial unique index, resolve duplicate open flags (keep the oldest per card and reason).
UPDATE "card_flags" AS "f" SET "resolved_at" = now() WHERE "f"."resolved_at" IS NULL AND EXISTS (SELECT 1 FROM "card_flags" AS "g" WHERE "g"."card_id" = "f"."card_id" AND "g"."reason" = "f"."reason" AND "g"."resolved_at" IS NULL AND "g"."id" < "f"."id");--> statement-breakpoint
CREATE UNIQUE INDEX "card_flags_open_card_reason_uq" ON "card_flags" USING btree ("card_id","reason") WHERE "card_flags"."resolved_at" IS NULL;--> statement-breakpoint
ALTER TABLE "card_states" ADD CONSTRAINT "card_states_state_range" CHECK ("card_states"."state" BETWEEN 0 AND 3);--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_difficulty_range" CHECK ("cards"."difficulty" BETWEEN 1 AND 3);--> statement-breakpoint
ALTER TABLE "review_logs" ADD CONSTRAINT "review_logs_rating_range" CHECK ("review_logs"."rating" BETWEEN 1 AND 4);--> statement-breakpoint
ALTER TABLE "review_logs" ADD CONSTRAINT "review_logs_state_range" CHECK ("review_logs"."state" BETWEEN 0 AND 3);--> statement-breakpoint
ALTER TABLE "user_stats" ADD CONSTRAINT "user_stats_singleton" CHECK ("user_stats"."id" = 1);