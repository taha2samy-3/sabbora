# ADR 0050: Phase 6 — Living Git Sync, OAuth 2.1 Discovery, Space Libraries, Admin Audit/SIEM, Back-Channel Logout, SCIM 2.0 & Security Hardening

- **Status:** Accepted
- **Date:** 2026-12-25

## Decisions
1. **Migration `0013_git_and_enterprise.sql`:**
   - `git_bindings` stores webhook secrets encrypted with AES-256-GCM (`APP_ENCRYPTION_KEY`). Webhook receiver `/api/webhooks/git/[bindingId]` verifies GitHub `x-hub-signature-256` HMAC SHA-256 (or GitLab token) in constant time (`safeEqual`), updates managed marker blocks (`<!-- sabbora:managed:start/end -->`), and returns a PR diagram comment snippet.
   - `space_libraries` stores shared Excalidraw component libraries per Space (`/api/spaces/[spaceId]/library`).
2. **OAuth 2.1 Discovery for MCP:** Exposes RFC 9728 (`/.well-known/oauth-protected-resource`) and RFC 8414 (`/.well-known/oauth-authorization-server`) metadata referencing the configured `OIDC_ISSUER`.
3. **Enterprise Governance (safe-by-default):**
   - `/admin/audit` UI + `GET /api/admin/audit?format=ndjson` SIEM export (admin only), plus optional `AUDIT_WEBHOOK_URL` forwarding.
   - Minimal SCIM 2.0 (`/api/scim/v2/Users`) disabled (`503`) unless `SCIM_BEARER_TOKEN` is set; constant-time bearer auth.
   - OIDC Back-Channel Logout 1.0 (`POST /api/auth/backchannel-logout`) verifying RS256 `logout_token` JWTs against the IdP's JWKS via Node built-in `crypto.verify` (zero new dependencies) and revoking sessions.
   - Zero-dep SMTP plaintext notifier (`smtp-notify.ts`, gated on `SMTP_HOST`, works directly against Mailpit) behind a decoupled `dispatchWorkerJob()` interface ready for future BullMQ extraction.
4. **P0.10 Security Hardening:**
   - Added per-IP sliding rate limiter (`authCallbackLimiterForIp`, 60 req/min) on `/auth/callback` and `/api/auth/backchannel-logout`.
   - Verified `assertSameOrigin` across all mutating cookie-authenticated routes (`bookmarks`, `notifications`, `embeds`, `workshop`, `import/drawio`, `pdfs`, `review`, `git-bindings`, `space library`).
5. **External Items Requiring Operator Infrastructure (not simulated in code):**
   - Testing Microsoft Teams on a real tenant with HTTPS + upload rights.
   - Validating the Helm chart on a disposable `kind`/`k3d` cluster (never against `do-fra1-prod`).
   - Air-gapped offline mirror/image bundle verification (`P4.8`) and shrinking the `tools` Docker image (~960 MB).
