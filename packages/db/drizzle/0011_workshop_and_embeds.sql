CREATE TABLE "workshop_sessions" (
	"scene_id" text PRIMARY KEY NOT NULL,
	"timer_duration_sec" integer DEFAULT 300 NOT NULL,
	"timer_ends_at" timestamp with time zone,
	"timer_running" boolean DEFAULT false NOT NULL,
	"voting_open" boolean DEFAULT false NOT NULL,
	"votes_per_user" integer DEFAULT 3 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workshop_votes" (
	"id" text PRIMARY KEY NOT NULL,
	"scene_id" text NOT NULL,
	"element_id" text NOT NULL,
	"user_id" text NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "embed_links" (
	"id" text PRIMARY KEY NOT NULL,
	"scene_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"label" text DEFAULT 'Embed' NOT NULL,
	"allowed_origins" jsonb DEFAULT '["*"]'::jsonb NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workshop_sessions" ADD CONSTRAINT "workshop_sessions_scene_id_scenes_id_fk" FOREIGN KEY ("scene_id") REFERENCES "public"."scenes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workshop_sessions" ADD CONSTRAINT "workshop_sessions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workshop_votes" ADD CONSTRAINT "workshop_votes_scene_id_scenes_id_fk" FOREIGN KEY ("scene_id") REFERENCES "public"."scenes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workshop_votes" ADD CONSTRAINT "workshop_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "embed_links" ADD CONSTRAINT "embed_links_scene_id_scenes_id_fk" FOREIGN KEY ("scene_id") REFERENCES "public"."scenes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "embed_links" ADD CONSTRAINT "embed_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workshop_votes_scene_el_user_uq" ON "workshop_votes" USING btree ("scene_id","element_id","user_id");--> statement-breakpoint
CREATE INDEX "workshop_votes_scene_idx" ON "workshop_votes" USING btree ("scene_id");--> statement-breakpoint
CREATE UNIQUE INDEX "embed_links_token_hash_uq" ON "embed_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "embed_links_scene_idx" ON "embed_links" USING btree ("scene_id");
