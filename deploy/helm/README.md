# Sabbora on Kubernetes (Helm)

The chart lives in [`sabbora/`](sabbora/). The rationale behind every decision is documented in [ADR 0035](../../docs/decisions/0035-helm-chart.md).

## Installation

```bash
helm install sabbora oci://ghcr.io/taha2samy-3/charts/sabbora --version 0.1.0 \
  --namespace sabbora --create-namespace \
  --set appUrl=https://board.example.com \
  --set ingress.host=board.example.com \
  --set oidc.issuer=https://idp.example.com/realms/acme \
  --set oidc.clientId=sabbora \
  --set secrets.oidcClientSecret='…' \
  --set root.email=admin@example.com
```

From a local clone of the repo: `helm install sabbora deploy/helm/sabbora …` with the same flags.

After installation, the chart `NOTES` print the redirect URI to configure in your IdP and how to read the root password.

## What Gets Installed

| Component | Kind | Notes |
|---|---|---|
| web | Deployment (2 replicas) + PDB | Runs database migrations as an init container before starting |
| realtime | Deployment (2 replicas) + PDB | Socket.IO. Replicas communicate via Valkey |
| kroki | Deployment | PlantUML. Cluster-internal only |
| postgresql, valkey, seaweedfs | StatefulSet each | For evaluation and small teams. Use managed services in production |
| Ingress | `/socket.io` to realtime, everything else to web | `proxy-body-size: 16m` and WebSocket timeouts (nginx) |
| NetworkPolicy | For data stores and Kroki | Allows traffic only from pods in the same release |

## Production

```yaml
postgresql: { enabled: false }
valkey: { enabled: false }
seaweedfs: { enabled: false }
s3: { endpoint: https://s3.eu-central-1.amazonaws.com, region: eu-central-1, bucket: sabbora-prod }
existingSecret: sabbora-secrets   # from External Secrets or Sealed Secrets
```

The `existingSecret` must contain these keys:
- `APP_SECRET`
- `APP_ENCRYPTION_KEY`
- `OIDC_CLIENT_SECRET`
- `ROOT_PASSWORD`
- `DATABASE_URL`
- `REDIS_URL`
- `S3_ACCESS_KEY`
- `S3_SECRET_KEY`
- `POSTGRES_PASSWORD` (only if `postgresql.enabled`)

## Secrets
- Any secret left empty is generated once and preserved across every `helm upgrade` (via `lookup`).
- The Secret has `helm.sh/resource-policy: keep`, so it is not deleted on `helm uninstall`. Deleting it would lose the encryption key and any stored IdP tokens.

## Images
Every tag matching `v1.2.3` publishes these images to GHCR along with the chart as an OCI artifact (`.github/workflows/release.yml`):
- `ghcr.io/taha2samy-3/sabbora-web`
- `ghcr.io/taha2samy-3/sabbora-tools`
- `ghcr.io/taha2samy-3/sabbora-realtime`

To cut a release, run `scripts/release.sh v1.2.3` from `main`. It pushes the branch, waits for CI on that commit, and pushes the tag. Then it waits for the release workflow and creates the GitHub Release with your own `gh` account, so the release shows up under your name and not `github-actions[bot]`.

## Testing
`mise run helm:check` lints and renders the chart twice: once with the bundled data stores, and once with external services. It does not talk to any cluster. CI runs it on every PR.
