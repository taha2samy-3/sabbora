# 0004: Self-Hosted, with Docker Compose as the Primary Deployment Method

- **Status:** Accepted
- **Date:** 2026-12-16
- **Spec:** [05-docker-compose](../specs/05-docker-compose.md)

## Context
Enterprise customers want their data hosted on their own infrastructure.

## Decision
A single `docker-compose.yml` is used by dev, CI, and customers, with optional services controlled via **profiles** (`idp`, `diagrams`, `dev`, `observability`, `backup`). Helm comes in Phase 4.

## Alternatives
- SaaS only: does not fit customer requirements.
- Kubernetes from day one: too heavy for smaller customers.

## Consequences
Everything must work without external internet access (bundled fonts and assets), and we must provide a clean upgrade path with backwards-compatible migrations.
