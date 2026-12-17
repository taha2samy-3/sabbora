# Sabbora

A whiteboard for companies, built on top of [`@excalidraw/excalidraw`](https://github.com/excalidraw/excalidraw), self-hosted with Docker Compose, with sign-in through your company's IdP (OIDC).

- **Plan:** [PLAN.md](PLAN.md)
- **What's done and what's left:** [docs/STATUS.md](docs/STATUS.md)
- **Phases & status:** [docs/phases](docs/phases/README.md)
- **Decisions (ADRs):** [docs/decisions](docs/decisions/README.md)
- **Specs:** [docs](docs/README.md)

## Local Development

**Prerequisites:** [mise](https://mise.jdx.dev) and Docker (with Compose v2). Nothing else is needed: mise installs the exact Node and pnpm versions.

```bash
mise trust && mise install     # Node 24 + pnpm (from mise.toml)
mise run setup                 # .env with random secrets + pnpm install
mise run up                    # Postgres, Valkey, Caddy, Keycloak, and Mailpit
mise run dev                   # migrations + Next.js on the host
```

Open **http://sabbora.localhost** and sign in with any test user (password: `password`):

| User | Groups | Role |
|---|---|---|
| `alice` | app-admins | admin |
| `bob` | design-team | member |
| `carol` | eng | member |
| `dave` | — | member |

### Root (Emergency Account)
On first run, a `.../setup?token=...` link is printed in the logs (valid for one hour). Open it to set the password, then sign in at **http://sabbora.localhost/root/login** and enroll TOTP.
If the link expired or you forgot the password: `mise run root:reset`.

### Full Stack in Docker (production-like)
```bash
mise run up:all                # builds the web and tools images and runs them (stop mise run dev first)
```

## Commands

| Command | Purpose |
|---|---|
| `mise run up` / `down` / `ps` / `logs` | Manage containers |
| `mise run dev` | Run the web app on the host |
| `mise run db:generate` | Generate a new migration from the Drizzle schema |
| `mise run db:migrate` | Apply migrations |
| `mise run check` | lint + typecheck + tests (same as CI) |
| `mise run smoke` | Real e2e: OIDC login/logout + root/TOTP (**resets root**) |
| `mise run root:reset` | Reset root password and TOTP |
| `mise run reset:data` | ⚠️ Deletes all local data |

`mise tasks` lists all available tasks.

## Repository Structure
```
apps/web/          Next.js 16: UI + API + auth (OIDC and root)
packages/db/       Drizzle schema + migrations
packages/shared/   IDs and shared utilities
infra/             Caddy, Keycloak realm, and Postgres init
docs/              Specs, ADRs, and phases
```

## Storage (Images)
The Compose stack includes **SeaweedFS** as S3 ([ADR 0020](docs/decisions/0020-seaweedfs-proxied-files.md)). If you already have an S3-compatible store (AWS, Ceph, licensed MinIO/AIStor, or Garage), set these variables in `.env`:
```bash
S3_ENDPOINT=https://s3.internal.example
S3_REGION=us-east-1
S3_BUCKET=sabbora
S3_ACCESS_KEY=...
S3_SECRET_KEY=...
```
And disable the `seaweedfs` service via `docker-compose.override.yml`. The app only speaks the standard S3 API.

**Supported images:** PNG, JPEG, GIF, WebP, AVIF, and **SVG** (must be safe: no scripts or external references, [ADR 0023](docs/decisions/0023-image-upload-validation.md)). Upload via the image tool, drag-and-drop, or paste.

## Notes
- **Port 80 already in use?** Change `HTTP_PORT`, `APP_URL`, and `OIDC_ISSUER` together in `.env` (for example `8088` and `http://sabbora.localhost:8088`), then run `mise run reset:data` so Keycloak re-imports with the new URL. See [ADR 0012](docs/decisions/0012-dev-networking.md) for details.
- Local dev runs over HTTP on `*.localhost`; production runs over HTTPS via `CADDY_SITE=your.domain`.
