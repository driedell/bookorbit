CREATE TABLE "fanfic_detect_queue" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"watch_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"library_id" integer NOT NULL,
	"source_url" text NOT NULL,
	"site" varchar(20) DEFAULT 'unknown' NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"reason" varchar(32) DEFAULT 'scheduled' NOT NULL,
	"claim_token" varchar(64),
	"claimed_at" timestamp with time zone,
	"lease_expires_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fanfic_detect_queue_status_chk" CHECK ("fanfic_detect_queue"."status" in ('pending', 'claimed', 'completed', 'failed')),
	CONSTRAINT "fanfic_detect_queue_reason_chk" CHECK ("fanfic_detect_queue"."reason" in ('scheduled', 'manual_scan')),
	CONSTRAINT "fanfic_detect_queue_site_chk" CHECK ("fanfic_detect_queue"."site" in ('ao3', 'ffn', 'wattpad', 'unknown'))
);
--> statement-breakpoint
ALTER TABLE "fanfic_detect_queue" ADD CONSTRAINT "fanfic_detect_queue_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfic_detect_queue" ADD CONSTRAINT "fanfic_detect_queue_watch_id_fanfic_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."fanfic_watches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfic_detect_queue" ADD CONSTRAINT "fanfic_detect_queue_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fanfic_detect_queue_watch_uidx" ON "fanfic_detect_queue" USING btree ("watch_id");--> statement-breakpoint
CREATE INDEX "fanfic_detect_queue_claim_idx" ON "fanfic_detect_queue" USING btree ("status","lease_expires_at","id");--> statement-breakpoint
CREATE INDEX "fanfic_detect_queue_user_status_idx" ON "fanfic_detect_queue" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "fanfic_detect_queue_library_idx" ON "fanfic_detect_queue" USING btree ("library_id","status");
