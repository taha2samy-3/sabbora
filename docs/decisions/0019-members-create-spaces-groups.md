# 0019: Regular Members Can Create Shared Spaces and Local Groups

- **Status:** Accepted
- **Date:** 2026-12-16
- **Spec:** [04-auth-idp-spaces](../specs/04-auth-idp-spaces.md) §5.1 and §6.2

## Context
There was an open question: should creating Shared Spaces and Local Groups be restricted to admins, or allowed for any member?

## Decision
**Any member can** create a Shared Space and a Local Group (confirmed by the product owner). Guests cannot.
- The creator of a space becomes its **owner**, and the creator of a group becomes its **manager**.
- Admins can disable this capability via the `ALLOW_MEMBER_CREATE_SPACES` and `ALLOW_MEMBER_CREATE_GROUPS` policies (default: `true`).
- IdP groups can never be created or modified from the application under any circumstances.

## Consequences
Teams can self-organize without waiting on an admin. Many duplicate spaces and groups may be created over time; this will be addressed in the admin console (Phase 4) with space/group listings, ownership transfer, and archiving.
