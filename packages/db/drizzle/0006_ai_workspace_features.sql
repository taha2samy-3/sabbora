ALTER TABLE "api_tokens" ADD COLUMN "allowed_space_ids" jsonb;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "allowed_collection_ids" jsonb;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "allowed_scene_ids" jsonb;--> statement-breakpoint
ALTER TABLE "collections" ADD COLUMN "rules_md" text;--> statement-breakpoint
ALTER TABLE "collections" ADD COLUMN "style_defaults" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE TABLE "scene_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"scene_id" text NOT NULL,
	"label" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"data" jsonb NOT NULL,
	"actor_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scene_links" (
	"id" text PRIMARY KEY NOT NULL,
	"from_scene_id" text NOT NULL,
	"from_element_id" text,
	"to_scene_id" text NOT NULL,
	"to_element_id" text,
	"kind" text DEFAULT 'board' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scene_search_index" (
	"scene_id" text NOT NULL,
	"item_key" text NOT NULL,
	"element_id" text,
	"source_kind" text NOT NULL,
	"content" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scene_search_index_scene_id_item_key_pk" PRIMARY KEY("scene_id","item_key")
);
--> statement-breakpoint
CREATE TABLE "templates" (
	"id" text PRIMARY KEY NOT NULL,
	"space_id" text,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"data" jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "scene_versions" ADD CONSTRAINT "scene_versions_scene_id_scenes_id_fk" FOREIGN KEY ("scene_id") REFERENCES "public"."scenes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_versions" ADD CONSTRAINT "scene_versions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_links" ADD CONSTRAINT "scene_links_from_scene_id_scenes_id_fk" FOREIGN KEY ("from_scene_id") REFERENCES "public"."scenes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_links" ADD CONSTRAINT "scene_links_to_scene_id_scenes_id_fk" FOREIGN KEY ("to_scene_id") REFERENCES "public"."scenes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_search_index" ADD CONSTRAINT "scene_search_index_scene_id_scenes_id_fk" FOREIGN KEY ("scene_id") REFERENCES "public"."scenes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "scene_versions_scene_created_idx" ON "scene_versions" USING btree ("scene_id","created_at");--> statement-breakpoint
CREATE INDEX "scene_links_from_idx" ON "scene_links" USING btree ("from_scene_id");--> statement-breakpoint
CREATE INDEX "scene_links_to_idx" ON "scene_links" USING btree ("to_scene_id");--> statement-breakpoint
CREATE INDEX "scene_search_tsv_idx" ON "scene_search_index" USING gin (to_tsvector('simple', "content"));--> statement-breakpoint
CREATE INDEX "templates_space_kind_idx" ON "templates" USING btree ("space_id","kind");
