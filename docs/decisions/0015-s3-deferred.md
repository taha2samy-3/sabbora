# 0015: Defer S3 Storage to Phase 1 and Re-Evaluate MinIO

- **Status:** Superseded by [0020](0020-seaweedfs-proxied-files.md)
- **Date:** 2026-12-16

## Context
Spec 05 includes MinIO in Compose. Phase 0 has no files yet (images and renders arrive in P1.3). Additionally, MinIO stopped distributing Docker images and binaries for its free edition in 2025, so we need to verify a supported image source before relying on it.

## Decision
- No S3 service in Phase 0, saving RAM on developer machines.
- In P1.3, choose between MinIO (if a supported image is available), Garage, SeaweedFS, and RustFS, and record an ADR. The code will speak only the S3 API, so any of them will work.

## Consequences
`.env` contains no S3 variables until P1.3.
