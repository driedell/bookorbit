ALTER TABLE "fanfic_watches" ADD COLUMN "pull_progress_stage" varchar(32);--> statement-breakpoint
ALTER TABLE "fanfic_watches" ADD COLUMN "pull_progress_detail" text;--> statement-breakpoint
ALTER TABLE "fanfic_watches" ADD COLUMN "pull_progress_percent" integer;--> statement-breakpoint
ALTER TABLE "fanfic_watches" ADD COLUMN "pull_progress_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "fanfic_watches" ADD CONSTRAINT "fanfic_watches_pull_progress_percent_chk" CHECK ("fanfic_watches"."pull_progress_percent" is null or ("fanfic_watches"."pull_progress_percent" >= 0 and "fanfic_watches"."pull_progress_percent" <= 100));