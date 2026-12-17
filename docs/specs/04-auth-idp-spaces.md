# Spec 04: IdP Authentication, Root User, and Spaces

**Status:** Draft · **Related:** [05-docker-compose](05-docker-compose.md), [02-links](02-links.md) (permissions)

## 1. Core Decisions

| Decision | Details |
|---|---|
| **IdP-first login** | All users sign in through the company's Identity Provider (Entra ID / Okta / Keycloak / Google Workspace / Authentik / ADFS...) |
| **OIDC only** ✅ (final decision) | The app speaks a single protocol — OpenID Connect — with no SAML or LDAP in application code. All modern IdPs (Entra, Okta, Google, Keycloak, Authentik) support it |
| **SAML & LDAP/AD (exception)** | If a customer's IdP only supports SAML or LDAP, we place **Keycloak** in front as a broker (included in compose under the `idp` profile), and the app still only sees OIDC |
| **Local root user** | One account with password + TOTP for initial setup and emergencies (if the IdP is down). Not for day-to-day use |
| **No password signup for regular users** | Disabled by default |
| **Personal Space per user** | Created automatically on first login, private to the user |
| **Shared Spaces** | For teams; membership is managed manually or via **IdP groups** |

## 2. Login Flow (OIDC)

```mermaid
sequenceDiagram
  actor U as User
  participant W as Web (Next.js)
  participant I as IdP (OIDC)
  participant DB as Postgres
  U->>W: GET /login
  W->>I: redirect /authorize (code + PKCE + state + nonce)
  I->>U: login page (+ company MFA)
  U->>I: credentials
  I->>W: redirect /auth/callback?code=...
  W->>I: POST /token (code + verifier)
  I-->>W: id_token + access_token + refresh_token
  W->>W: verify id_token (iss, aud, nonce, exp, signature via JWKS)
  W->>DB: upsert identity (issuer + sub), user, and group sync
  W->>DB: create personal space (if first time)
  W->>DB: create session
  W-->>U: Set-Cookie session (HttpOnly, Secure, SameSite=Lax) → redirect /
```

- **Authorization Code + PKCE** always, along with `state` and `nonce`.
- **Scopes:** `openid profile email offline_access` + groups scope if required by the IdP.
- **Discovery:** Via `OIDC_ISSUER/.well-known/openid-configuration`, so no endpoints are hardcoded.

### 2.1 Identity Key
- Users are identified by **`(issuer, sub)`**, not email, since emails can change or be recycled.
- Email, name, and avatar are updated on every login.
- Linking an existing account to a new identity (e.g., migrating IdPs): root/admin only, recorded in the audit log.

### 2.2 Multiple IdPs (Optional)
- Multiple **IdP connections** can be configured (e.g., employees on Entra, contractors on Keycloak).
- The login page asks for the user's email and routes to the right IdP by **domain** (`@acme.com` → Entra), or shows buttons if the admin prefers.
- If only one IdP is configured, `/login` redirects immediately (no intermediate page).

## 3. Provisioning & Groups

### 3.1 JIT (Just-in-Time) Provisioning
- First login = creates the user + their **Personal Space**.
- **Optional allowlist:** `OIDC_ALLOWED_GROUPS`. When set, users not in any listed group cannot sign in ("Contact your admin").

### 3.2 Group Mapping
Groups are read from a configurable claim (`OIDC_GROUPS_CLAIM`, default `groups`):

| Mapping | Example | Result |
|---|---|---|
| Group → **Instance role** | `app-admins` → `admin` | Platform roles |
| Group → **Shared Space** | `design-team` → Space "Design" (editor) | Automatic membership |

- **Sync runs on every login and token refresh:** if removed from a group in the IdP, the user is removed from the space.
- IdP-synced memberships display a 🔗 icon and cannot be edited manually in the app (must be changed in the IdP).
- Manual memberships coexist without conflict: effective role = the highest of the two.
- ⚠️ **Entra ID:** If a user belongs to > 200 groups, the token includes an overage claim instead of the groups list. Fix: query groups from Microsoft Graph, or have the admin scope specific groups to the app (preferred). Documented in the setup guide.

### 3.3 Deprovisioning
| Event | Behavior |
|---|---|
| User disabled in IdP | Next refresh fails → all sessions revoked, realtime connections disconnected |
| **Back-channel logout** (if supported by IdP) | `POST /auth/backchannel-logout` → immediate revocation |
| **SCIM 2.0** (Phase 4) | `/scim/v2/Users` & `/scim/v2/Groups` → create, disable, and sync groups before first login |
| Personal Space of a disabled user | Preserved. Admin can **transfer ownership** (to a manager or another space) or delete per **retention policy** (default: deleted 90 days after deactivation, configurable) |

## 4. Root User

### 4.1 Purpose
1. **Initial setup:** Before any IdP is configured.
2. **Break-glass:** If the IdP is down or misconfigured.
3. **Instance administration:** IdP connections, group mappings, policies, and licensing.

### 4.2 Creation
- On first startup: if no root exists, created from:
  - `ROOT_EMAIL` and `ROOT_PASSWORD` in `.env`, **or**
  - If `ROOT_PASSWORD` is unset, logs a one-time **bootstrap token** in `web` logs (valid 1 hour); root visits `/setup?token=...` to set the password.
- **Mandatory TOTP** from the very first login.
- Password hashed with **argon2id**.

### 4.3 Security
| Control | Details |
|---|---|
| Separate path | `/root/login`, not linked from the regular login page |
| `ROOT_LOGIN_ENABLED` | Can be disabled after IdP setup, and re-enabled via `.env` in emergencies |
| `ROOT_ALLOWED_IPS` | Optional CIDR allowlist |
| Rate limit + lockout | 5 failed attempts → 15-minute lockout |
| Short session | 1 hour, no "remember me" |
| Audit | Every root action is logged |
| CLI password reset | `docker compose exec web pnpm cli root:reset` (if password or TOTP is lost) |

### 4.4 Root & Private Content
Root **cannot view** Personal Space contents by default:
- Can manage spaces (transfer ownership, delete, inspect storage sizes) without opening content.
- **Break-glass content access** (if policy allows): requires a reason, is recorded in the audit log, and (optionally) notifies the space owner.

## 5. Roles

### 5.1 Instance Level
| Role | Permissions |
|---|---|
| **root** | Everything + IdP and instance settings (single local account) |
| **admin** | Manage users, shared spaces, policies, and audit log (via IdP group) |
| **member** | Personal Space + create shared spaces (if policy allows) + join spaces |
| **guest** | No Personal Space; sees only what is explicitly shared with them (e.g., contractors) |

### 5.2 Content Level (Space / Folder / Board)
The same 4 roles apply at any level, granted to a **user** or a **group**:

| Role | UI Label | View | Comment | Edit | Share with others | Delete / Move |
|---|---|---|---|---|---|---|
| **viewer** | Can view | ✅ | ❌ | ❌ | ❌ | ❌ |
| **commenter** | Can comment | ✅ | ✅ | ❌ | ❌ | ❌ |
| **editor** | Can edit | ✅ | ✅ | ✅ | ✅ up to ≤ editor (if setting enabled, §6.3) | ✅ within same space |
| **owner** | Full access | ✅ | ✅ | ✅ | ✅ any role | ✅ + transfer ownership |

## 6. Spaces

### 6.1 Types
| | **Personal Space** | **Shared Space** |
|---|---|---|
| Creation | Automatic on first login | Admin, or member if policy allows |
| Count | One per user | Unlimited |
| Members | Owner only | Manual and/or IdP groups |
| Sharing | Share a specific board or folder with users/groups (view / comment / edit) or via share link | Same + space-wide permissions |
| Moving | A board can be moved to a shared space (requires editor role there) | Can be moved to another space |
| After user deactivation | §3.3 | Unaffected |

### 6.2 Groups
Groups are the **primary way** to manage permissions: instead of adding 30 people to a board one by one, add a group and grant it a role.

| | **IdP Group** 🔗 | **Local Group** |
|---|---|---|
| Source | From the IdP (`groups` claim or SCIM) | Created inside the app |
| Created by | IdP admin | Instance admin, or any member if `ALLOW_MEMBER_CREATE_GROUPS=true` |
| Members | Synced on login, refresh, and SCIM; read-only in app | Managed by **group managers** (creator + anyone they add) |
| Examples | `eng`, `design-team`, `finance` | "Q1 Launch squad", "Client X reviewers" |
| Visibility | All members (so they can share with it) | All members, or **private** (visible only to members and managers) |

- **Local group members** can be users or IdP groups (nesting limited to 1 level to avoid cycles and complexity). Example: "Launch squad" = `design-team` + `eng` + Sara.
- Deleting a group removes all of its shares (with a warning showing the number of affected boards and spaces).
- If an IdP group disappears from the IdP, it is marked **orphaned** and its shares are frozen (not deleted) for an admin to decide.

### 6.3 Sharing
#### Share Dialog (on any board, folder, or space)
```
┌─ Share "Roadmap Q1" ─────────────────────────────────────┐
│ [ Add people or groups...                    ] [Can edit ▾]│
│                                                           │
│ 👥 design-team 🔗        (12 members)      Can edit    ▾ │
│ 👥 Client X reviewers    (4 members)       Can comment ▾ │
│ 👤 Sara Ali (you)                          Owner         │
│ 👤 Omar Hassan                             Can view    ▾ │
│ ── Inherited from folder "2026 Plans" ──────────────────  │
│ 👥 eng 🔗                (40 members)      Can view      │
│                                                           │
│ General access:  [ Only people added ▾ ]                  │
│                  · Only people added                      │
│                  · Anyone in the company with the link: View / Comment / Edit │
│ [Copy link]                                    [Done]     │
└───────────────────────────────────────────────────────────┘
```
- **Autocomplete** searches both people and groups. Groups show member count and 🔗 if synced from the IdP.
- **Inherited permissions** are displayed separately and cannot be edited here (with a link to where they are inherited from).
- **Notifications** sent to added users (in-app + email, with a "Notify people" toggle). For groups, notifications are optional and default to Off if the group has > 50 members.
- **Bulk:** Select multiple boards in the dashboard → Share.

#### Inheritance
```
Space  ─▶  Folder  ─▶  Sub-folder  ─▶  Board
```
- Permissions flow top-down: if `eng` has **view** on the space, it has view on every folder and board inside.
- You can **elevate** permissions at a lower level: `eng` has view on the space, but **edit** on the "Architecture" folder.
- **No deny (intentional):** Permissions are **additive only** — you cannot say "everyone except X". To restrict something, place it in a separate folder or space with tighter permissions. This keeps permissions understandable and easy to audit (same model as Google Drive).
- Moving between folders changes inherited permissions, with a warning: "Omar will lose access after moving".

#### Who Can Share
| Setting | Scope | Default |
|---|---|---|
| Editors can share and change permissions | Per board, folder, or space | On |
| Viewers & commenters can copy, download, or export | Per board, folder, or space | On |
| Sharing with people **outside** the space | Instance policy | On |
| Sharing with **guests** | Instance policy | Off |
| Max role for "Anyone with the link" | Instance policy | Comment |

#### "Shared with me"
- Dashboard page listing all boards and folders shared with you (directly or via a group), filterable by group and sharer.
- **"Who has access"** on any board shows the effective list after expanding groups and inheritance — essential for auditing.

### 6.4 Effective Permission Calculation
```
effective(user, scene) = max over:
  - role(user, scene.space)                         -- direct membership
  - role(g, scene.space)        for g in groups(user)   -- group membership
  - share(p, c)  for c in ancestors(scene.collection) ∪ {scene}
                 for p in {user} ∪ groups(user)     -- shares on folders and the board itself
  - generalAccess(scene)  if user is a member of the instance (not guest)
  - shareLink(scene, token)  if policy allows

groups(user) = direct groups ∪ local groups containing an IdP group the user belongs to
```
- **Instance admins are not automatic members** of any space. This protects Personal Space privacy.
- Permission logic lives in a **single place**, `packages/shared/permissions.ts`, shared by `web`, `realtime`, and `worker`, with extensive table-driven unit tests covering all combinations.
- **Performance:**
  - `groups(user)` is cached in the session and updated on refresh or when a group changes.
  - The effective role for each `(user, scene)` is cached in Redis for 60 seconds.
  - Any share or group change emits an invalidation event.
- **Live permission changes while a user has a board open:** The realtime server receives an event:
  - If downgraded from edit to view, the editor switches to view-only immediately.
  - If access is removed completely, the board closes and shows "Access removed".

### 6.5 Share Links (Policy)
| Policy | Default |
|---|---|
| Share links enabled | On (within the instance only, login required) |
| Public links (no login) | **Off** |
| Max link expiration | 30 days |
| Link password | Optional |

## 7. Sessions

- **Server-side sessions** in Postgres (cached in Redis); the cookie only holds a random session ID.
- Session lifetime: 8 hours idle timeout, 7 days max lifetime (both configurable).
- **IdP refresh token** is stored encrypted (AES-GCM with `APP_ENCRYPTION_KEY`) and refreshed every 15 minutes. If refresh fails, the session is revoked.
- **Realtime server:** `web` issues a **short-lived ticket** (60-second JWT) to connect to the socket. `realtime` subscribes to Redis channel `session:revoked` to disconnect immediately.
- **CSRF:** `SameSite=Lax` + double-submit token for mutations.
- **RP-initiated logout:** Signing out logs out of the app, and (optionally) out of the IdP as well (`end_session_endpoint`).

## 8. Data Model

```sql
user          (id, email, name, avatar_url, instance_role, status, created_at, last_login_at, deactivated_at)
identity      (id, user_id, idp_id, issuer, subject, raw_claims jsonb, UNIQUE(issuer, subject))
idp_connection(id, name, type 'oidc', issuer, client_id, client_secret_enc, scopes, groups_claim,
               domains text[], allowed_groups text[], enabled)
root_account  (id, email, password_hash, totp_secret_enc, last_login_at)
session       (id, user_id | root_id, idp_refresh_token_enc, expires_at, last_seen_at, ip, user_agent)
"group"       (id, source 'idp'|'local', idp_id NULL, external_id NULL, name, description,
               visibility 'public'|'private', status 'active'|'orphaned', created_by, created_at)
group_member  (group_id, member_type 'user'|'group', member_id, role 'manager'|'member', source 'idp'|'manual')
group_mapping (id, group_id, target_type 'instance_role'|'space', target_id, role)
space         (id, type 'personal'|'shared', name, owner_user_id, settings jsonb, created_at, deleted_at)
space_member  (space_id, principal_type 'user'|'group', principal_id, role, source 'manual'|'idp')
collection    (id, space_id, parent_id, name, settings jsonb)
collection_share (collection_id, principal_type 'user'|'group', principal_id, role, granted_by, created_at)
scene         (id, space_id, collection_id, title, data jsonb, general_access 'restricted'|'view'|'comment'|'edit', settings jsonb, ...)
scene_share   (scene_id, principal_type 'user'|'group', principal_id, role, granted_by, created_at)
share_link    (id, scene_id, token_hash, role, expires_at, password_hash)
-- settings: { editorsCanShare, viewersCanExport }
audit_log     (id, actor_type 'user'|'root'|'system', actor_id, action, target_type, target_id, metadata jsonb, ip, created_at)
```

> This replaces `Organization`, `Membership`, and `Team` in [PLAN.md](../PLAN.md). The entire instance = one company (self-hosted). If we build SaaS later, we add `tenant_id` to the tables.

## 9. Libraries

- **Better Auth**:
  - Generic OIDC / SSO plugin for IdP connections.
  - Email + password for root only (disabled for all other users).
  - Two-factor plugin for TOTP.
  - Post-login hooks for group sync and Personal Space creation.
- If Better Auth proves limiting for anything (back-channel logout, refresh revalidation), the fallback is **`openid-client`** (certified OIDC library) + our own session layer. **2-day spike** to decide.

## 10. Configuration (`.env`)

```bash
APP_URL=https://whiteboard.acme.local
APP_SECRET=                       # openssl rand -base64 48
APP_ENCRYPTION_KEY=               # 32 bytes base64, for encrypting secrets and refresh tokens

# Primary IdP (can be edited and extended from the Admin UI later)
OIDC_ISSUER=https://login.microsoftonline.com/<tenant>/v2.0
OIDC_CLIENT_ID=
OIDC_CLIENT_SECRET=
OIDC_SCOPES="openid profile email offline_access"
OIDC_GROUPS_CLAIM=groups
OIDC_ADMIN_GROUPS=app-admins
OIDC_ALLOWED_GROUPS=              # empty = anyone in the IdP
OIDC_GROUP_SPACE_MAP="design-team:Design:editor,eng:Engineering:editor"

# Root
ROOT_EMAIL=root@acme.local
ROOT_PASSWORD=                    # empty = bootstrap token printed in logs
ROOT_LOGIN_ENABLED=true
ROOT_ALLOWED_IPS=                 # example: 10.0.0.0/8

# Policies
ALLOW_MEMBER_CREATE_SPACES=true
PERSONAL_SPACE_RETENTION_DAYS=90
PUBLIC_LINKS_ENABLED=false
```

Settings in `.env` are **seeded** into the DB on first run; afterwards they can be edited in the **Admin UI** (and `.env` wins if set, to support GitOps).

## 11. Phases

| Phase | Scope | Estimate |
|---|---|---|
| **A1** (with Plan Phase 0–1) | Root bootstrap + TOTP, single OIDC login + JIT, Personal Space, sessions, Keycloak dev realm in compose | 2 weeks |
| **A2** (with Plan Phase 2–3) | Share dialog (users + groups, view/comment/edit), Local groups + IdP group sync, Shared Spaces, folders & inheritance, "Shared with me" & "Who has access", share links, live permission changes in realtime, Admin UI, audit log | 3–4 weeks |
| **A3** (with Plan Phase 4) | Multiple IdPs + domain routing, back-channel logout, SCIM, retention & ownership transfer, break-glass content access, Keycloak broker guide (SAML & LDAP) | 2–3 weeks |

## 12. Acceptance Criteria
- [ ] `docker compose --profile idp up` → signing in with a test Keycloak user works and creates their Personal Space.
- [ ] Signing in with Entra ID, Okta, and Google Workspace works via `.env` alone (no IdP-specific code).
- [ ] Removing a user from an IdP group → loses access to the space on next refresh (≤ 15 minutes).
- [ ] Disabling a user in the IdP → socket disconnects and session is revoked.
- [ ] Root can sign in while the IdP is down, and root login from an IP outside the allowlist is rejected.
- [ ] An instance admin cannot open a board in someone else's Personal Space (API, UI, and realtime).
- [ ] Sharing a board from a Personal Space with a group as viewer → all members see it in "Shared with me" and none can edit.
- [ ] A group with edit on a folder → members can edit all boards inside, including boards created after sharing.
- [ ] A local group containing an IdP group → a new member of the IdP group receives access automatically.
- [ ] Downgrading a group from edit to view while members have the board open → they switch to view-only in < 5 seconds.
- [ ] A viewer attempting to send an edit directly over the socket → rejected by the server.
- [ ] "Who has access" matches `effective()` for every user (property-based test).
- [ ] All root and admin actions appear in the audit log.
