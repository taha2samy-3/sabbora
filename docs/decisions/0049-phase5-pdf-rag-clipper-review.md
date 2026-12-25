# ADR 0049: Phase 5 — PDF++ Library, Smart Connections Embeddings, Web Clipper & SM-2 Review

- **Status:** Accepted
- **Date:** 2026-12-25

## Decisions
1. **Migration `0012_pdfs_and_embeddings.sql`:**
   - `pdf_documents` + `pdf_annotations`: PDFs stored in SeaweedFS (`%PDF-` magic-byte check, 25 MB limit, permission-checked proxy `/api/pdfs/[id]/file`), with page-level deep-link citations `[p.N](/pdf/<id>#page=N)`.
   - `doc_embeddings`: stored as Postgres `double precision[]` so stock `postgres:17` works out of the box without requiring the `pgvector` extension.
   - `review_cards`: per-user SM-2 spaced repetition state extracted from `#review` docs (`Q:/A:` or `Front :: Back`).
2. **Smart Connections (`embeddings.ts`):** Uses optional OpenAI-compatible/Ollama `EMBEDDING_API_URL` when configured, falling back automatically to deterministic Arabic/Latin normalized trigram/bigram hashed unit vectors (`local-hash-v1`).
3. **Web Clipper (`POST /api/clip`):** Authenticates via scoped personal access token (`userFromBearer`), enforcing write scope and space/folder restrictions.
4. **MCP tool #70 (`find_related`):** Exposes semantic similarity lookup across accessible Docs and Boards over MCP.
