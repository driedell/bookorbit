ALTER TABLE "fanfic_watches" ADD COLUMN "pull_progress_current" integer;--> statement-breakpoint
ALTER TABLE "fanfic_watches" ADD COLUMN "pull_progress_total" integer;--> statement-breakpoint
ALTER TABLE "fanfic_watches" ADD COLUMN "pull_progress_mode" varchar(16);--> statement-breakpoint
ALTER TABLE "fanfic_watches" ADD CONSTRAINT "fanfic_watches_pull_progress_current_nonneg_chk" CHECK ("fanfic_watches"."pull_progress_current" is null or "fanfic_watches"."pull_progress_current" >= 0);--> statement-breakpoint
ALTER TABLE "fanfic_watches" ADD CONSTRAINT "fanfic_watches_pull_progress_total_nonneg_chk" CHECK ("fanfic_watches"."pull_progress_total" is null or "fanfic_watches"."pull_progress_total" >= 0);--> statement-breakpoint
ALTER TABLE "fanfic_watches" ADD CONSTRAINT "fanfic_watches_pull_progress_mode_chk" CHECK ("fanfic_watches"."pull_progress_mode" is null or "fanfic_watches"."pull_progress_mode" in ('offscreen', 'tab'));