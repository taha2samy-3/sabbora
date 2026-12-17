# 0035: Helm chart

- **Status:** Accepted
- **Date:** 2026-12-17
- **Phase:** P4.6

## Context
Many companies run everything on Kubernetes. Docker Compose is sufficient for a single server, but not for multiple replicas, managed databases, or cluster Ingress and TLS.

## Decision
- **Single chart** in `deploy/helm/sabbora`: includes `web`, `realtime`, and `kroki`, with optional bundled Postgres, Valkey, and SeaweedFS.
  - Bundled data stores are enabled by default for quick evaluation. Both `NOTES.txt` and the README advise using managed services in production.
- **Migrations init container on `web`:**
  - The app creates the root account on startup, so tables must exist before it starts.
  - A Helm hook would not work: `pre-install` runs before the bundled Postgres is created, and `post-install` runs after `web` starts.
  - Each pod runs `migrate.ts` under a `pg_advisory_lock`, so pods wait on each other; subsequent pods see nothing left to apply.
- **Secrets:**
  - Any empty secret is generated once and preserved across upgrades (via `lookup`), with `resource-policy: keep` on the Secret.
  - Alternatively, `existingSecret` supports External Secrets or Sealed Secrets.
- **`realtime` does not need sticky sessions:** browsers connect over WebSocket only, and replicas coordinate through the Valkey adapter.
- **Security:**
  - Non-root, `drop: [ALL]`, seccomp `RuntimeDefault`, and no service account token mounted.
  - A `NetworkPolicy` isolates the data stores and Kroki so only pods in the release can reach them, mirroring Compose's internal network.
- **Images:**
  - A `v*.*.*` tag publishes `sabbora-web`, `sabbora-tools`, and `sabbora-realtime` to GHCR, along with the chart as an OCI artifact.
  - Nothing is published from branches or PRs.
- **Verification:** `mise run helm:check` lints and renders the chart with both bundled and external data stores, and verifies that missing required values fail with a clear error message. This runs on every PR without needing a cluster.

## Alternatives
- **Bitnami charts as dependencies for Postgres and Redis:** their image licensing/terms changed, and the chart would be much heavier. Official upstream images are simpler, and production deployments should use managed services anyway.
- **Kustomize:** good for teams maintaining custom forks of manifests. Helm is more standard for customer installations and supports automatic secret generation.

## Consequences
- The init container uses the tools image (~960MB), so the first pull on each node takes some time ([ADR 0018](0018-tools-image.md)).
- The chart has not been tested on a live cluster; CI only runs lint and template rendering.
- Keycloak is not bundled in the chart: the organization's IdP is external.
