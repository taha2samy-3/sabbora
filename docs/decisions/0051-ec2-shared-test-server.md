# 0051: Shared Test Server on One EC2 Instance, with Keycloak in Production Mode

- **Status:** Accepted
- **Date:** 2026-12-27

## Context
We need a development and test server that people can reach over the internet, without a VPN. It keeps Keycloak as the identity provider, and [ADR 0017](0017-keycloak-dev-mode.md) only covers Keycloak for development.

## Decision
- **One `t4g.medium` in its own VPC**, described by `deploy/ec2/cloudformation.yaml`. It runs about 5 hours a day in standard CPU mode. A timer on the server powers it off, and a daily EventBridge schedule stops it if the timer fails.
- **DuckDNS with an automatic public IPv4 address.** The address changes at every start, so a boot service updates the name. An Elastic IP would also be billed while the server is stopped.
- **`docker-compose.prod.yml` and `Caddyfile.prod` are separate files.** The base files and the development setup do not change.
- **Keycloak shares the domain, under `/idp`,** as in [ADR 0012](0012-dev-networking.md). Containers reach the public URL through Caddy's network alias, so the issuer is identical for browsers and for the web app.
- **Keycloak paths are closed by default.** The internet can reach only the `sabbora` realm and static resources. The admin console, the admin API, and the `master` realm need an address in `ADMIN_ALLOWED_IPS`. Root sign-in uses the same list, checked by Caddy and again by the web app, because a Next.js server action can be posted to any page.
- **Two-factor sign-in is part of the login flow**, not a setting on each user. A one-time script creates the flows, because the realm import cannot, and then deletes the bootstrap account.
- **Releases are installed through Systems Manager** by a GitHub workflow that gets short-lived AWS credentials (OIDC). It can run one command: install version X.Y.Z.

## Alternatives
- Admin access only through a Systems Manager tunnel: the console signs in on the public hostname, so the `master` realm would have to be public anyway.
- Secrets in SSM Parameter Store: `.env` is enough for one server, and Compose already reads it.

## Consequences
- When the administrator's home address changes, they must update the list through Systems Manager.
- There are no backups. Losing the disk loses the data.
- A new server has no CPU credits, so its first start is slow.
- To take someone's access away, disable the account in Keycloak: the app's 15-minute token refresh then fails and ends the session. Removing the groups only blocks the next sign-in, because the refresh does not check `OIDC_ALLOWED_GROUPS`. Keycloak's own "sign out" does not help: the app asks for `offline_access`, and Keycloak keeps those sessions separately.
