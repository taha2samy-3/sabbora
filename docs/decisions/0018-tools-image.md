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
The `tools` image was heavy (~960MB, later 1.89 GB) because it installed all `web` dependencies, including `next`. **Done in [ADR 0053](0053-notifications-ranking-graph-actions-thumbnails.md):** the `@sabbora/tools` package installs only what the migrator and CLI import, and the image is now 276 MB.
