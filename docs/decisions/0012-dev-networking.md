# 0012: Single Hostname `sabbora.localhost` via Caddy in Dev

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
In OIDC, the issuer URL must be **identical** from both the browser and the server. If Keycloak runs inside Docker, the browser sees it at `localhost` while the web container sees it at `keycloak:8080`, causing an issuer mismatch.

## Decision
- Everything goes through **Caddy** at `http://sabbora.localhost` (browsers automatically resolve `*.localhost` to `127.0.0.1`).
- Caddy has a **network alias** `sabbora.localhost` inside the Docker network, so containers reach the exact same URL.
- Keycloak is mounted under `/idp`, making the issuer `http://sabbora.localhost/idp/realms/sabbora` from everywhere.
- Caddy listens on the same port inside and outside (`HTTP_PORT`, default `80`) so the URL remains identical.
- **Dev uses HTTP** (browsers treat `*.localhost` as a secure context). Production uses HTTPS (Caddy TLS).
- When the web app runs on the host (`mise run dev`), Caddy proxies to `host.docker.internal:3000`.

## Alternatives
- `/etc/hosts` on every machine: requires sudo and is inconvenient.
- TLS in dev with Caddy's internal CA: containers would need to trust the CA, adding unnecessary complexity.

## Consequences
If port 80 is already in use on a machine, you change `HTTP_PORT` and `APP_URL` together. The web app on the host must be able to reach `sabbora.localhost` (the `dev` task verifies this).
