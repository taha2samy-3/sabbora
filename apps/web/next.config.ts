import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  transpilePackages: ["@sabbora/db", "@sabbora/rich-blocks", "@sabbora/shared"],
  serverExternalPackages: ["@node-rs/argon2"],
  poweredByHeader: false,
  // the floating dev badge covers the editor's top-left controls; errors still open the overlay
  devIndicators: false,
  // dev server is reached through Caddy at http://sabbora.localhost (ADR 0012)
  allowedDevOrigins: ["sabbora.localhost", "*.sabbora.localhost"],
  // framing (X-Frame-Options / frame-ancestors) is set at run time by src/proxy.ts (ADR 0033)
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default config;
