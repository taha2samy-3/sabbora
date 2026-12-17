# 0017: Keycloak in Dev: `start-dev` + Realm Import + `offline_access`

- **Status:** Accepted
- **Date:** 2026-12-16

## Decision
- The `idp` profile runs Keycloak with `start-dev --import-realm` against a separate database in the same Postgres instance.
- The `sabbora` realm (`infra/keycloak/realms/sabbora-realm.json`) defines a client with PKCE, a groups mapper, and 4 test users.
- The client secret and URLs are injected from environment variables at import time (`${OIDC_CLIENT_SECRET}` and `${APP_URL}`).
- Users are assigned the `offline_access` role. The app requests the `offline_access` scope (required by Entra for refresh tokens), which Keycloak rejects without this role.

## Consequences
- The realm file must be named `<realm>-realm.json` (Keycloak rejects other names).
- The import runs only once (`IGNORE_EXISTING`). If you edit the file, run `mise run reset:data` or drop the `keycloak` database.
- For production (as a SAML/LDAP broker): use `start` with TLS, a real hostname, and a realm without test users (Phase 4).
