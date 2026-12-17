# 0020: SeaweedFS for S3, with files proxied through the app (not presigned URLs)

- **Status:** Accepted (resolves [0015](0015-s3-deferred.md))
- **Date:** 2026-12-16

## Decision
- **SeaweedFS 4.x** (Apache-2.0) is the default S3 backend in Compose: a single container (master + volume + filer + S3), with the credentials file generated from `.env` at startup.
- The app speaks the **standard S3 API** (`@aws-sdk/client-s3` with `forcePathStyle`), so any other S3-compatible store (AWS, Ceph, MinIO, or Garage) works by simply changing `S3_ENDPOINT`.
- The bucket is created automatically on first use.
- **The browser never talks to S3 directly:** uploads and downloads go through `/api/scenes/:id/files/:fileId`, with an authorization check on every request. Files are served with `Content-Disposition: attachment` and `CSP: sandbox` (so an uploaded SVG cannot execute as a page on our origin).

## Alternatives
- **MinIO:** No official images for the free community edition currently.
- **Garage:** Requires manual cluster layout setup.
- **RustFS:** Still very new (1.0).
- **Presigned URLs:** Faster for large files, but require exposing S3 to the browser and do not allow instant revocation. We can revisit this if performance requires it.

## Consequences
All files pass through Node, which is acceptable for board images (10MB maximum).
