ALTER TABLE "fanfic_watches" DROP CONSTRAINT "fanfic_watches_site_chk";--> statement-breakpoint
ALTER TABLE "fanfic_watches" ADD CONSTRAINT "fanfic_watches_site_chk" CHECK ("fanfic_watches"."site" in ('ao3', 'ffn', 'wattpad', 'royalroad', 'unknown'));--> statement-breakpoint
ALTER TABLE "fanfic_detect_queue" DROP CONSTRAINT "fanfic_detect_queue_site_chk";--> statement-breakpoint
ALTER TABLE "fanfic_detect_queue" ADD CONSTRAINT "fanfic_detect_queue_site_chk" CHECK ("fanfic_detect_queue"."site" in ('ao3', 'ffn', 'wattpad', 'royalroad', 'unknown'));
