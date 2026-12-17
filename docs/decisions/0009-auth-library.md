# 0009: `openid-client` + Our Own Sessions (Not Better Auth)

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
We need: OIDC-only auth, group sync on every login and refresh, back-channel logout, a Root user with TOTP, and sessions that the realtime server can revoke immediately.

## Decision
- **`openid-client` v6** (certified OIDC library) for discovery, PKCE, token exchange, and refresh.
- Our own lightweight session layer (Postgres, [0014](0014-sessions-in-postgres.md)).
- Root user: `@node-rs/argon2` for passwords and `otpauth` for TOTP.

## Alternatives
- **Better Auth:** provides a lot out of the box, but most of it we don't need (social login, email/password for everyone), and we would end up fighting its abstractions for group sync, back-channel logout, and our schema.
- **Auth.js:** same issues, plus a different session model.

## Consequences
Slightly more code (~500 lines), but fully understood and easy to audit. Requires solid tests for the callback and session flows.
