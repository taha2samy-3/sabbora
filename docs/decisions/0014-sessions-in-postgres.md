# 0014: Sessions in Postgres, Cookie Holds Only a Random Token

- **Status:** Accepted
- **Date:** 2026-12-16

## Decision
- The `sabbora_session` cookie holds a random 32-byte token, and the DB stores only the **SHA-256 hash of the token**. If the DB is leaked, attackers cannot hijack active sessions.
- `HttpOnly`, `SameSite=Lax`, and `Secure` when `APP_URL` uses HTTPS.
- Idle timeout: 8 hours; absolute timeout: 7 days; Root user: 1 hour.
- The IdP refresh token is stored encrypted (AES-256-GCM using `APP_ENCRYPTION_KEY`).
- Redis caching for sessions will be added in Phase 2 alongside realtime if needed.

## Alternatives
- JWT in the cookie: cannot be revoked immediately.

## Consequences
Every request performs a simple indexed query. Session revocation is immediate.
