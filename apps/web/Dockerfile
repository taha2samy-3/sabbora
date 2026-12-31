# syntax=docker/dockerfile:1.7
# Sabbora web — multi-target build (spec 05 §7)
#   target "web"   : Next.js standalone server (non-root)
#   target "tools" : migrations + admin CLI   (node packages/db/src/migrate.ts | node apps/web/src/cli.ts …)
ARG NODE_IMAGE=node:24-alpine

FROM ${NODE_IMAGE} AS base
RUN npm install -g pnpm@12.29.0 && npm cache clean --force
ENV PNPM_HOME=/pnpm NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# ── manifests only, so dependency layers cache well ──
FROM base AS manifests
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY apps/realtime/package.json apps/realtime/
COPY packages/db/package.json packages/db/
COPY packages/rich-blocks/package.json packages/rich-blocks/
COPY packages/shared/package.json packages/shared/
COPY packages/tools/package.json packages/tools/

FROM manifests AS build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm --filter @sabbora/web build

# Only what migrate.ts and cli.ts import (packages/tools/package.json), hoisted into one
# node_modules so apps/web/src/cli.ts resolves it too. No Next.js (ADR 0018 → ADR 0053).
FROM manifests AS tools-deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@sabbora/tools..." --config.node-linker=hoisted

FROM ${NODE_IMAGE} AS tools
WORKDIR /app
ENV NODE_ENV=production
COPY --from=tools-deps /app/node_modules ./node_modules
COPY --from=tools-deps /app/package.json ./
COPY packages/db ./packages/db
COPY packages/shared ./packages/shared
COPY apps/web/package.json ./apps/web/
COPY apps/web/src/cli.ts ./apps/web/src/
COPY apps/web/src/lib ./apps/web/src/lib
# fail the build if an import of the migrator or the CLI cannot be resolved
RUN node --input-type=module -e "await import('drizzle-orm/postgres-js/migrator'); await import('/app/packages/db/src/client.ts'); await import('/app/apps/web/src/lib/root.ts'); await import('/app/apps/web/src/lib/env.ts')" \
 && find packages apps -name '*.test.ts' -delete
USER node
CMD ["node", "packages/db/src/migrate.ts"]

FROM ${NODE_IMAGE} AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
