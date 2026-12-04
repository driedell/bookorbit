ALTER TABLE "fanfic_watches" ADD COLUMN "new_content_unread" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "fanfic_watches" ADD COLUMN "content_downloaded_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "fanfic_watches_user_new_content_idx" ON "fanfic_watches" USING btree ("user_id","new_content_unread");