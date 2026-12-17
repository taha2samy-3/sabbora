# 0016: Internal Packages Distributed as TypeScript Source, Executed Directly by Node 24

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
We need `packages/db` (migrations) and the CLI to run without Next.js, and we do not want a separate build step for each package.

## Decision
- Packages export `src/*.ts` directly (`"exports": "./src/index.ts"`).
- Next.js compiles them via `transpilePackages`.
- Node 24 executes the exact same files using **type stripping**, e.g. `node packages/db/src/migrate.ts` and `node apps/web/src/cli.ts`.
- Relative imports include the `.ts` extension, and `tsconfig` enables `allowImportingTsExtensions` and `erasableSyntaxOnly` (meaning no `enum`, `namespace`, or parameter properties).

## Consequences
No `dist/` directories or package build steps. We must stick to erasable TypeScript syntax. Files in `apps/web/src/lib` that are used by the CLI must not import `next/*` or `server-only`.
