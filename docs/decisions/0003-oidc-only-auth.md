# 0003: OIDC-Only Auth + Local Root User

- **Status:** Accepted
- **Date:** 2026-12-16
- **Spec:** [04-auth-idp-spaces](../specs/04-auth-idp-spaces.md)

## Context
The product is deployed at companies that already have an IdP. The product owner requested relying on the IdP and preferred OIDC.

## Decision
- The application speaks **OpenID Connect only** (Authorization Code + PKCE).
- SAML and LDAP are not in our codebase. If a customer needs them, use **Keycloak as a broker**.
- **One local Root user** (password + TOTP) for initial setup and emergency access.
- No password-based login for other users.

## Alternatives
- Direct SAML support: more code and dependencies, plus a well-known history of XML signature vulnerabilities.
- Email/password for all users: goes against the IdP-first goal.

## Consequences
Smaller, easier-to-audit auth codebase. IdPs that do not support OIDC require an additional Keycloak instance.
