# syntax=docker/dockerfile:1.7
# Sabbora realtime (Socket.IO, ADR 0031): Node 24 runs the TypeScript source directly (ADR 0016).
ARG NODE_IMAGE=node:24-alpine

FROM ${NODE_IMAGE} AS base
RUN npm install -g pnpm@12.29.0 && npm cache clean --force
ENV PNPM_HOME=/pnpm
WORKDIR /app

FROM base AS realtime
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY apps/realtime/package.json apps/realtime/
COPY packages/db/package.json packages/db/
COPY packages/rich-blocks/package.json packages/rich-blocks/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@sabbora/realtime..."
COPY tsconfig.base.json ./
COPY packages/db/src packages/db/src
COPY packages/shared/src packages/shared/src
COPY apps/realtime/src apps/realtime/src
ENV NODE_ENV=production REALTIME_PORT=3002
USER node
EXPOSE 3002
HEALTHCHECK --interval=10s --timeout=3s --retries=12 CMD wget -qO- http://127.0.0.1:3002/healthz || exit 1
CMD ["node", "apps/realtime/src/server.ts"]
