# 0033: Microsoft Teams: tab in an iframe, popup login, and a partitioned cookie

- **Status:** Accepted
- **Date:** 2026-12-16
- **Spec:** [phases](../phases/README.md) P2.7

## Context
Users want to open Sabbora directly inside Teams without switching to a browser: from the sidebar, or as a tab in a chat, channel, or meeting.

Teams renders tabs inside an iframe on `teams.microsoft.com`, which creates two problems:
- The IdP login page cannot be opened inside an iframe.
- Our session cookie is `SameSite=Lax`, so the browser will not send it in a third-party iframe.

## Decision
- **`TEAMS_ENABLED`** (default `false`):
  - When disabled: `X-Frame-Options: DENY` and `frame-ancestors 'none'` remain as before, and `/teams/*` routes return 404.
  - When enabled: `frame-ancestors` allows only Teams and Microsoft 365 domains.
  - These headers are set at runtime in `src/proxy.ts` rather than at build time in `next.config`, so the same image works in both modes.
  - Uploaded files keep their strict CSP, including `frame-ancestors 'none'`.
- **Login flow:**
  1. The tab calls `/api/me`. If not signed in, it displays "Sign in".
  2. Clicking it opens a popup via `authentication.authenticate`. That popup is a top-level window on our origin, so the standard IdP login works normally.
  3. `/teams/auth-end` generates a random code, stores it in Valkey for 60 seconds, and returns it to the tab via `notifySuccess`.
  4. The tab sends the code to `POST /api/teams/session`. The code is deleted on first read (`GETDEL`), making it single-use.
  5. The server creates a new session for the same user with the same IdP refresh token (so the 15-minute re-check still applies), setting its cookie as `SameSite=None; Secure; Partitioned`. This cookie is sent only inside Teams and does not affect the regular browser session.
- **Tabs:**
  - `/teams/tab`: the personal app opens the boards list; a pinned tab opens `/s/<board>`, after which everything works just like in the browser (realtime, permissions, links).
  - `/teams/config`: lets the user pick a board they have access to (using the same search as `[[`), and `setConfig` sets `contentUrl` and `websiteUrl`.
- **`mise run teams:package`:** outputs `manifest.json` (v1.19), two PNG icons, and a zip package in `dist/teams`, with no dependencies beyond `node:zlib`.
  - The manifest defines a personal tab and a configurable tab for channels, chats, and meetings (side panel and stage).
  - Requires an `https` `APP_URL`. If `TEAMS_APP_ID` is empty, the script generates a GUID and prints it for `.env`.

## Alternatives
- **Teams SSO (`getAuthToken`) with Entra ID:** requires an Entra app registration and assumes the IdP is Entra or trusts it. We support any OIDC IdP, so the popup flow works universally. We can add SSO later for Entra-based organizations.
- **Making the main session cookie `SameSite=None`:** weakens CSRF protection in regular browsers for a requirement specific to Teams.

## Consequences
- Teams requires HTTPS, Valkey (for the auth code), and an admin able to upload a custom app to the tenant.
- CI tests only the disabled state (headers and 404). The popup and iframe inside Teams itself require a real tenant and are not covered by CI.
- Signing out inside Teams revokes only the Teams session.
