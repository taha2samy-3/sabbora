ALTER TABLE "scene_notes" ADD COLUMN "dir" text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "scene_notes" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "scene_notes" ADD COLUMN "labels" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "scenes" ADD COLUMN "note_legend" jsonb DEFAULT '{}'::jsonb NOT NULL;