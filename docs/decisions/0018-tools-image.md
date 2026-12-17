# 0018: Separate `sabbora-tools` Image for Migrations and CLI

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
The `web` image (Next.js standalone) contains only the compiled server, so it does not include the migrator or CLI sources.

## Decision
`apps/web/Dockerfile` defines two targets:
- `web`: standalone, non-root, ~290MB.
- `tools`: production dependencies + sources, used to run `node packages/db/src/migrate.ts` (the `migrate` service) and `node apps/web/src/cli.ts`.

## Consequences
The `tools` image is heavy (~960MB) because it installs all `web` dependencies, including `next`. **Needs optimization:** a dedicated CLI package with minimal dependencies (Phase 1).
