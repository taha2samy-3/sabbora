# 0006: Additive-Only Permissions (No Deny)

- **Status:** Accepted
- **Date:** 2026-12-16
- **Spec:** [04-auth-idp-spaces](../specs/04-auth-idp-spaces.md) §6.3

## Context
We have groups and inheritance (space → folder → board). Deny rules create conflicts that are hard to reason about.

## Decision
`effective = max(all sources)`, and permissions are strictly additive. If you need to restrict access to something, place it in a separate folder or space.

## Alternatives
- Allow + deny with precedence rules (like NTFS): flexible, but hard to explain and audit.

## Consequences
"Who has access" is easy to compute and understand. Rare edge cases will require organizing folders differently.
