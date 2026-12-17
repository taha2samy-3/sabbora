# 0008: Node 24, pnpm 12, TypeScript 6, and Next.js 16

- **Status:** Accepted
- **Date:** 2026-12-16

## Decision
| Tool | Version | Why |
|---|---|---|
| Node.js | **24 LTS** | Stable LTS supported by all dependencies. Node 26 LTS is still new, so we will wait a bit |
| pnpm | **12.x** (pinned in `packageManager`) | Latest major |
| TypeScript | **6.0.x** | Many tools still rely on TS 6's JS API rather than TS 7 (the native compiler). Re-evaluate after Phase 1 |
| Next.js | **16.x** (App Router) | Latest stable |
| React | **19.x** | Required by Next 16, and supported by Excalidraw 0.18 |
| Postgres | **17** | |

## Consequences
The Docker base image is `node:24-alpine`. Any major upgrade requires a new ADR.
