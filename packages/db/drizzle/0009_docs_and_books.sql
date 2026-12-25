ALTER TABLE "collections" ADD COLUMN "view_mode" text DEFAULT 'grid' NOT NULL;--> statement-breakpoint
ALTER TABLE "scenes" ADD COLUMN "kind" text DEFAULT 'board' NOT NULL;--> statement-breakpoint
ALTER TABLE "scenes" ADD COLUMN "doc_md" text;--> statement-breakpoint
ALTER TABLE "scenes" ADD COLUMN "sort_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "scenes" ADD COLUMN "properties" jsonb DEFAULT '{}'::jsonb NOT NULL;