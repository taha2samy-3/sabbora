-- E1 (plan 0004): index every arm of the search predicate.
-- `sab_search_norm` mirrors normalizeSearchText() in apps/web/src/lib/doc-core.ts:
-- NFD, strip Latin accents + Arabic tashkeel/dagger alef/tatweel, fold alef/teh marbuta/alef maqsura.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE OR REPLACE FUNCTION sab_search_norm(t text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  AS $$ SELECT translate(regexp_replace(normalize(t, NFD), '[\u0300-\u036f\u064B-\u065F\u0670\u0640]', '', 'g'), 'أإآٱةى', 'ااااهي') $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scene_search_content_trgm_idx" ON "scene_search_index" USING gin ("content" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scene_search_norm_trgm_idx" ON "scene_search_index" USING gin (sab_search_norm("content") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "comments_body_tsv_idx" ON "comments" USING gin (to_tsvector('simple', "body"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "comments_body_trgm_idx" ON "comments" USING gin ("body" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "comments_body_norm_trgm_idx" ON "comments" USING gin (sab_search_norm("body") gin_trgm_ops);
