# 0011: Drizzle ORM + postgres.js

- **Status:** Accepted
- **Date:** 2026-12-16

## Decision
- **Drizzle ORM** for schema and queries, and **drizzle-kit** for migrations (SQL files generated and reviewed in PRs).
- **postgres.js** as the driver.
- Migrations run from `packages/db` via a small script (not `drizzle-kit push`) so the exact same mechanism works inside the `migrate` container.

## Alternatives
- Prisma: requires an engine binary and is awkward for complex queries (permissions).
- Kysely: great query builder, but lacks built-in schema/migration tooling.

## Consequences
The schema is defined in TypeScript and shared across web, worker, and realtime.
