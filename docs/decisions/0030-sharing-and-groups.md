# 0030: Sharing and groups: a single `effective()` function, and share links become shares

- **Status:** Accepted
- **Date:** 2026-12-16
- **Spec:** [04-auth-idp-spaces](../specs/04-auth-idp-spaces.md) §5.2 and §6.2–6.5

## Context
In Phase 1, access was determined solely by space membership. Phase 2 adds:
- Sharing a board or folder with a person or group.
- Groups synced from the IdP, as well as local groups.
- General access ("everyone in the organization").
- Share links.

The realtime server (P2.1) must compute the exact same access result.

## Decision
- **Single source of truth:** `effectiveAccess(facts)` in `@sabbora/shared` is a pure function.
  - It takes all preloaded facts: space membership, ancestor folder shares, board shares, general access, and policy ceiling.
  - It returns the highest role and its source (additive only, [ADR 0006](0006-additive-permissions.md)).
  - Covered by table-driven tests and a property test verifying that adding a grant never lowers access.
- **Loading in `@sabbora/db/access`** (`sceneAccess`, `folderRole`, `spaceRole`, and `groupsOf`). Used by the web app now, and the realtime server will use the same code.
- **Groups:**
  - **IdP:** one group per value in the `groups` claim (`external_id`). Created the first time a user signs in with it, and membership is synced on every login and token refresh. If removed from the group in the IdP, the user loses access on the next refresh.
  - **Local:** any member can create one (ADR 0019), only managers can edit it, and it can be private. It can include an IdP group, one level deep only.
  - Deleting a group removes all of its shares.
- **General access** on a board: `restricted`, `view`, `comment`, or `edit`.
  - Applies to any signed-in non-guest user.
  - Capped by `MAX_LINK_ROLE` (default `comment`), and the same ceiling applies to share links.
- **Share links materialize into shares:**
  - When a signed-in user opens `/join/{token}`, a share is created for them on the board with the link's role, along with `link_id` and `expires_at`.
  - Disabling the link deletes the shares created from it. Once expired, `effectiveAccess` ignores them.
  - This ensures every subsystem (APIs, files, realtime) sees the same permission without needing a special cookie.
  - The raw token is never stored—only its hash. Link lifetime is capped at `SHARE_LINK_MAX_DAYS` (30). There are no public links.
- **Who can share:** owners can grant any role, editors can grant up to editor (`canGrant`), and no one can modify a grant they could not have issued.
- **Commenters write notes** (notes are our comments) and can edit or delete only their own notes.
- **"Who has access":** expands groups and evaluates each person through the same `sceneAccess`, so it can never diverge from actual enforcement.
- **Any permission change** publishes an event on Valkey (`sab:permissions`), which the realtime server consumes (ADR 0031).

## Deferred
- Link passwords.
- Notifications (in-app and email) for newly shared users.
- Orphaned IdP groups, since without SCIM we cannot know when a group was deleted in the IdP.
- Caching roles in Redis, as the queries are lightweight; we can add it if needed.
- Space-level sharing, which arrives with Shared Spaces in Phase 3.

## Consequences
- Every route continues calling `sceneForUser(db, user, id)` as before, and all new permission rules take effect automatically.
- A folder can now be opened by someone who is not a member of its space, provided that folder or an ancestor folder is shared with them.
