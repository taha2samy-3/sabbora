# Spec 05: Running with Docker Compose

**Status:** Draft · **Related:** [04-auth-idp-spaces](04-auth-idp-spaces.md), [03-diagrams](03-diagrams.md) (Kroki)

## 1. Goal

Run the entire platform with a single command on any server with Docker:

```bash
cp .env.example .env      # configure IdP and secrets
docker compose up -d
```

The same compose setup is used by:
- **Developers** locally (with the `dev` profile).
- **Customers** in production (self-hosted).
- **CI** for e2e tests (Playwright against the real stack).

## 2. Services

| Service | Image | Role | Profile |
|---|---|---|---|
| `proxy` | `caddy:2` | Reverse proxy + TLS (automatic, or company certs) | core |
| `web` | `ghcr.io/<org>/app-web` | Next.js: UI, API, and auth | core |
| `realtime` | `ghcr.io/<org>/app-realtime` | Socket.IO collab | core |
| `worker` | `ghcr.io/<org>/app-worker` | BullMQ: thumbnails, exports, server render (Playwright/Chromium), link index, retention | core |
| `migrate` | same image as `web` | One-shot: DB migrations + seed before `web` starts | core |
| `postgres` | `postgres:17` | Database | core |
| `redis` | `valkey/valkey:8` (or `redis:7`) | Pub/sub, queues, cache, presence | core |
| `minio` | `minio/minio` | S3 for files, images, and renders | core |
| `minio-init` | `minio/mc` | One-shot: create bucket and policy | core |
| `keycloak` | `quay.io/keycloak/keycloak:26` | Dev IdP, or broker for SAML & LDAP | `idp` |
| `kroki` + `kroki-bpmn` | `yuzutech/kroki*` | Server-side diagrams (PlantUML, D2, etc.) | `diagrams` |
| `mailpit` | `axllent/mailpit` | Email capture in dev | `dev` |
| `otel-collector` | `otel/opentelemetry-collector-contrib` | Traces, metrics, logs → SigNoz | `observability` |
| `backup` | small image with `pg_dump` + `mc mirror` | Scheduled backups | `backup` |

> If a customer uses managed Postgres, S3, or Redis, they update the URLs in `.env` and disable the bundled service (via `docker-compose.override.yml`, or an `external-deps` profile).

## 3. Network & Ports

```
             :443 / :80
Internet ───▶ proxy ──┬─▶ web:3000        (/, /api, /auth)
                      ├─▶ realtime:3002   (/socket.io)
                      ├─▶ minio:9000      (/files/* — presigned URLs)
                      └─▶ keycloak:8080   (/idp/* — when profile idp is enabled)

internal network (not exposed externally):
  web, realtime, worker ─▶ postgres:5432, redis:6379, minio:9000, kroki:8000
```

- **`proxy` is the only service with exposed ports.** In the `dev` profile, DB, Redis, and MinIO console ports are bound to `127.0.0.1` only for debugging.
- Kroki is on the `internal` network only, **with no outbound internet** ([03-diagrams](03-diagrams.md) §10).

## 4. `docker-compose.yml` (Draft)

```yaml
name: whiteboard

x-app-env: &app-env
  env_file: .env
  environment:
    DATABASE_URL: postgres://app:${POSTGRES_PASSWORD}@postgres:5432/app
    REDIS_URL: redis://redis:6379
    S3_ENDPOINT: http://minio:9000
    S3_PUBLIC_URL: ${APP_URL}/files
    S3_BUCKET: app
    S3_ACCESS_KEY: ${MINIO_ROOT_USER}
    S3_SECRET_KEY: ${MINIO_ROOT_PASSWORD}
    KROKI_URL: http://kroki:8000
  restart: unless-stopped
  networks: [internal, egress]       # egress: to reach external IdP and unfurl

services:
  proxy:
    image: caddy:2
    ports: ["80:80", "443:443"]
    volumes:
      - ./infra/caddy/Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
    environment:
      APP_DOMAIN: ${APP_DOMAIN}
    depends_on:
      web: { condition: service_healthy }
      realtime: { condition: service_healthy }
    networks: [internal, public]
    restart: unless-stopped

  migrate:
    <<: *app-env
    image: ghcr.io/<org>/app-web:${APP_VERSION:-latest}
    command: ["pnpm", "db:migrate-and-seed"]
    restart: "no"
    depends_on:
      postgres: { condition: service_healthy }

  web:
    <<: *app-env
    image: ghcr.io/<org>/app-web:${APP_VERSION:-latest}
    build: { context: ., dockerfile: apps/web/Dockerfile }
    depends_on:
      migrate: { condition: service_completed_successfully }
      redis: { condition: service_healthy }
      minio-init: { condition: service_completed_successfully }
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://localhost:3000/api/health"]
      interval: 10s
      retries: 10

  realtime:
    <<: *app-env
    image: ghcr.io/<org>/app-realtime:${APP_VERSION:-latest}
    build: { context: ., dockerfile: apps/realtime/Dockerfile }
    depends_on:
      redis: { condition: service_healthy }
      migrate: { condition: service_completed_successfully }
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://localhost:3002/health"]
      interval: 10s

  worker:
    <<: *app-env
    image: ghcr.io/<org>/app-worker:${APP_VERSION:-latest}
    build: { context: ., dockerfile: apps/worker/Dockerfile }
    shm_size: 1gb                    # Chromium
    depends_on:
      migrate: { condition: service_completed_successfully }

  postgres:
    image: postgres:17
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: app
    volumes:
      - pg_data:/var/lib/postgresql/data
      - ./infra/postgres/init:/docker-entrypoint-initdb.d:ro   # creates keycloak database
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app"]
      interval: 5s
    networks: [internal]
    restart: unless-stopped

  redis:
    image: valkey/valkey:8
    command: ["valkey-server", "--appendonly", "yes"]
    volumes: [redis_data:/data]
    healthcheck:
      test: ["CMD", "valkey-cli", "ping"]
      interval: 5s
    networks: [internal]
    restart: unless-stopped

  minio:
    image: minio/minio
    command: ["server", "/data", "--console-address", ":9001"]
    environment:
      MINIO_ROOT_USER: ${MINIO_ROOT_USER}
      MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD}
    volumes: [minio_data:/data]
    healthcheck:
      test: ["CMD", "mc", "ready", "local"]
      interval: 5s
    networks: [internal]
    restart: unless-stopped

  minio-init:
    image: minio/mc
    entrypoint: ["/bin/sh", "/init.sh"]
    volumes: [./infra/minio/init.sh:/init.sh:ro]
    environment:
      MINIO_ROOT_USER: ${MINIO_ROOT_USER}
      MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD}
    depends_on:
      minio: { condition: service_healthy }
    networks: [internal]
    restart: "no"

  keycloak:
    profiles: [idp]
    image: quay.io/keycloak/keycloak:26.0
    command: ["start", "--import-realm", "--http-relative-path=/idp", "--proxy-headers=xforwarded", "--hostname=${APP_URL}/idp"]
    environment:
      KC_DB: postgres
      KC_DB_URL: jdbc:postgresql://postgres:5432/keycloak
      KC_DB_USERNAME: keycloak
      KC_DB_PASSWORD: ${KEYCLOAK_DB_PASSWORD}
      KC_HTTP_ENABLED: "true"
      KC_HEALTH_ENABLED: "true"
      KC_BOOTSTRAP_ADMIN_USERNAME: ${KEYCLOAK_ADMIN:-admin}
      KC_BOOTSTRAP_ADMIN_PASSWORD: ${KEYCLOAK_ADMIN_PASSWORD}
    volumes:
      - ./infra/keycloak/realms:/opt/keycloak/data/import:ro
    depends_on:
      postgres: { condition: service_healthy }
    networks: [internal]
    restart: unless-stopped

  kroki:
    profiles: [diagrams]
    image: yuzutech/kroki
    environment:
      KROKI_SAFE_MODE: secure
      KROKI_BPMN_HOST: kroki-bpmn
    networks: [internal]
    restart: unless-stopped

  kroki-bpmn:
    profiles: [diagrams]
    image: yuzutech/kroki-bpmn
    networks: [internal]
    restart: unless-stopped

  mailpit:
    profiles: [dev]
    image: axllent/mailpit
    ports: ["127.0.0.1:8025:8025"]
    networks: [internal]

networks:
  internal: { internal: true }   # no internet: postgres, redis, minio, kroki
  egress: {}                     # web, realtime, worker (IdP and unfurl)
  public: {}                     # proxy (ports 80/443)

volumes:
  pg_data: {}
  redis_data: {}
  minio_data: {}
  caddy_data: {}
```

> This draft will be reviewed and tested in Phase 0. Details that may change: image versions, Keycloak flags, and MinIO healthcheck.
>
> `internal: true` blocks outbound internet. That is why `web`, `worker`, and `realtime` are also attached to `egress` (they need to reach external IdPs and unfurl URLs in [02-links](02-links.md) §7), while Kroki, Postgres, Redis, and MinIO remain on `internal` only.

## 5. Profiles: Usage Examples

| Scenario | Command |
|---|---|
| Full local dev (test Keycloak + Mailpit + diagrams) | `docker compose --profile dev --profile idp --profile diagrams up -d` |
| Production with company IdP (Entra / Okta) | `docker compose up -d` |
| Production with SAML or LDAP IdP (Keycloak broker) | `docker compose --profile idp up -d` |
| + PlantUML & D2 diagrams | Add `--profile diagrams` |
| + Monitoring | Add `--profile observability` |

To avoid repeating flags: set `COMPOSE_PROFILES=idp,diagrams` in `.env`.

## 6. Keycloak for Dev (Pre-configured Realm)

`infra/keycloak/realms/dev-realm.json` is imported automatically and includes:
- **Client** `whiteboard` (confidential, redirect `${APP_URL}/auth/callback`, and a mapper for the `groups` claim).
- **Groups:** `app-admins`, `design-team`, `eng`.
- **Test users** (password = `password`, **dev only**):

| User | Groups | Effective role |
|---|---|---|
| `alice` | app-admins | instance admin |
| `bob` | design-team | member + Space "Design" |
| `carol` | eng | member + Space "Engineering" |
| `dave` | — | member (Personal Space only) |

- `.env.example` is pre-configured to point to this Keycloak instance, so the first `up` works with zero configuration.
- ⚠️ This realm is **never imported in production**. Production includes an empty realm template + a guide for connecting SAML and LDAP.

## 7. Images

- **Multi-stage Dockerfiles** per app:
  - `web`: Next.js with `output: "standalone"`, on `node:22-alpine`, non-root user.
  - `worker`: based on `mcr.microsoft.com/playwright` with Chromium pre-installed.
- Images are built and published to **GHCR** from CI on every release (`vX.Y.Z` and `latest`), multi-arch (`amd64` + `arm64`), signed with **cosign** and accompanied by an **SBOM**.
- `build:` is included in compose for developers (`docker compose build`); customers only `pull`.

## 8. Configuration

- **`.env.example`** documented line by line, containing all variables from [04-auth](04-auth-idp-spaces.md) §10 + `POSTGRES_PASSWORD`, `MINIO_ROOT_*`, `KEYCLOAK_*`, `APP_DOMAIN`, `APP_VERSION`, `SMTP_*`, and `COMPOSE_PROFILES`.
- **`scripts/init-env.sh`** creates `.env` from the example and generates all secrets randomly (`openssl rand`).
- **`web` refuses to start** if any secret is missing, weak, or still set to its default value, with an error message naming the variable.

## 9. TLS
| Case | Setup |
|---|---|
| Public domain | Caddy obtains a Let's Encrypt certificate automatically |
| Internal network + company cert | Place in `infra/caddy/certs/`, referenced by `Caddyfile` |
| Local dev | `https://localhost` using Caddy's internal CA |
| Behind a load balancer | `TLS_MODE=off` → Caddy serves HTTP only with trusted proxies |

## 10. Upgrades & Backups

**Upgrade:**
```bash
# update APP_VERSION in .env
docker compose pull
docker compose up -d        # migrate runs automatically before web
```
- Migrations are **forward-only** and backwards-compatible with the previous release for one release cycle (expand / contract), enabling safe rollback.

**Backup** (`backup` profile):
- Daily `pg_dump` + `mc mirror` of the bucket to a customer-configured target (another S3 bucket or NFS).
- Retention: 7 daily and 4 weekly backups.
- `scripts/restore.sh` + monthly restore test in CI against a sample dump.

## 11. Air-Gapped Install
For companies whose servers have no internet access:
```bash
./scripts/bundle.sh v1.2.0      # docker save all images → whiteboard-v1.2.0.tar.zst
# On the server:
docker load < whiteboard-v1.2.0.tar.zst && docker compose up -d
```
- All fonts, Excalidraw assets, and Mermaid bundles are **baked into the image** (no CDN).

## 12. Server Requirements
| Setup | CPU | RAM | Disk |
|---|---|---|---|
| Core only (≤ 50 users) | 2 vCPU | 4 GB | 20 GB + files |
| + Keycloak + Kroki | 4 vCPU | 8 GB | 30 GB + files |
| ≥ 500 users | Kubernetes (Helm chart, Phase 4) | | |

## 13. Files to Create in Phase 0
```
docker-compose.yml
docker-compose.override.example.yml   # external DB, S3, and dev ports
.env.example
scripts/init-env.sh
scripts/bundle.sh
scripts/restore.sh
infra/caddy/Caddyfile
infra/postgres/init/01-keycloak-db.sql
infra/minio/init.sh
infra/keycloak/realms/dev-realm.json
apps/web/Dockerfile
apps/realtime/Dockerfile
apps/worker/Dockerfile
```

## 14. Acceptance Criteria
- [ ] On a clean machine: `./scripts/init-env.sh && docker compose --profile idp up -d` → in under 5 minutes, signing in as `alice` works.
- [ ] `docker compose down && up` → no data is lost.
- [ ] Postgres, Redis, MinIO, and Kroki are not reachable from outside the server (port scan in CI).
- [ ] Upgrading from one version to the next works without manual intervention.
- [ ] Restoring from a backup recovers boards and files intact.
- [ ] Air-gapped install runs with zero outbound internet requests.
