# @sabbora/tools

Dependency manifest only. The `tools` target in `apps/web/Dockerfile` installs this package's production dependencies, hoisted, so the image can run:

- `node packages/db/src/migrate.ts` (the migrate service and the Helm init container)
- `node apps/web/src/cli.ts root:reset` (the admin CLI)

It does this without pulling in Next.js and the rest of the web app's dependencies.

If either entry point starts importing a new npm package, add that package here. CI builds the image, and the `tools` smoke check runs both entry points' imports.
