// Validated server configuration (spec 04 §10). Parsed lazily so `next build` works without secrets.
import { z } from "zod";

const csv = z
  .string()
  .default("")
  .transform((s) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  );
const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? def : ["1", "true", "yes", "on"].includes(v)));
const secret = (min: number) =>
  z
    .string()
    .min(min)
    .refine(
      (v) => !v.includes("CHANGE_ME"),
      "still has the CHANGE_ME placeholder — run mise run setup",
    );

const schema = z.object({
  APP_URL: z.url().transform((u) => u.replace(/\/+$/, "")),
  APP_SECRET: secret(32),
  APP_ENCRYPTION_KEY: secret(1).refine(
    (v) => Buffer.from(v, "base64").length === 32,
    "must be 32 random bytes, base64 encoded (openssl rand -base64 32)",
  ),
  DATABASE_URL: z.string().min(1),
  /** Max Postgres connections per web instance (default 25 to handle concurrent AI + editor saves). */
  DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(100).default(25),

  OIDC_ISSUER: z.url(),
  OIDC_CLIENT_ID: z.string().min(1),
  OIDC_CLIENT_SECRET: secret(1),
  OIDC_SCOPES: z.string().default("openid profile email offline_access"),
  OIDC_GROUPS_CLAIM: z.string().default("groups"),
  OIDC_ADMIN_GROUPS: csv,
  OIDC_ALLOWED_GROUPS: csv,
  /** allow an http:// issuer outside *.localhost (never in production) */
  OIDC_ALLOW_INSECURE: bool(false),

  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().min(1).default("sabbora"),
  S3_ACCESS_KEY: secret(1),
  S3_SECRET_KEY: secret(1),

  /** Valkey/Redis: caches and shared counters. Empty = in-memory fallbacks (one instance only). */
  REDIS_URL: z.union([z.url(), z.literal("")]).default(""),

  /** Kroki (diagram engines on our own server, ADR 0028). Empty = server engines are off. */
  KROKI_URL: z
    .union([z.url(), z.literal("")])
    .default("")
    .transform((u) => u.replace(/\/+$/, "")),

  /** the most "everyone in the company" and share links may give (spec 04 §6.3) */
  MAX_LINK_ROLE: z.enum(["viewer", "commenter", "editor"]).default("commenter"),
  /** share links last at most this many days (spec 04 §6.5) */
  SHARE_LINK_MAX_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  /**
   * Public read-only embeds (`/embed/<token>`, ADR 0048): anyone with the link can read the board
   * without signing in. Off by default; when on, only owners create them and they always expire
   * within SHARE_LINK_MAX_DAYS.
   */
  PUBLIC_EMBEDS_ENABLED: bool(false),
  /** origins allowed to frame `/embed/*` (space separated CSP sources); empty = this app only */
  EMBED_FRAME_ANCESTORS: z.string().default(""),
  /** sharing with guests (instance policy, spec 04 §6.3) */
  ALLOW_SHARE_WITH_GUESTS: bool(false),
  /** members may create local groups (ADR 0019) */
  ALLOW_MEMBER_CREATE_GROUPS: bool(true),

  /** personal access tokens for the MCP server (ADR 0034): longest life a token may have */
  API_TOKEN_MAX_DAYS: z.coerce.number().int().min(1).max(365).default(90),

  /**
   * Excalidraw libraries (ADR 0041): the public catalog the server may install from.
   * Empty = no catalog (air-gapped); point it at an internal mirror of the same layout.
   */
  LIBRARY_CATALOG_URL: z
    .union([z.url(), z.literal("")])
    .default("https://libraries.excalidraw.com")
    .transform((u) => u.replace(/\/+$/, "")),
  /**
   * Icons and logos (ADR 0041): an Iconify API the server may search and download SVGs from.
   * Empty = off (air-gapped), or point it at a self-hosted Iconify API.
   */
  ICON_SOURCE_URL: z
    .union([z.url(), z.literal("")])
    .default("https://api.iconify.design")
    .transform((u) => u.replace(/\/+$/, "")),
  /** more hosts (comma separated) whose https .excalidrawlib files may be installed by URL */
  LIBRARY_ALLOWED_HOSTS: z.string().default(""),

  /** Microsoft Teams tabs (P2.7, ADR 0033): lets Teams frame the app; needs an https APP_URL */
  TEAMS_ENABLED: bool(false),
  /** the Teams app id (a GUID) that `mise run teams:package` writes into the manifest */
  TEAMS_APP_ID: z.union([z.uuid(), z.literal("")]).default(""),

  /** Optional OpenAI-compatible or Ollama embeddings endpoint for Smart Connections (Phase 5). */
  EMBEDDING_API_URL: z.union([z.url(), z.literal("")]).default(""),
  EMBEDDING_API_KEY: z.string().default(""),
  EMBEDDING_MODEL: z.string().default("nomic-embed-text"),

  /** Phase 6 enterprise integrations (all optional; disabled safely when unset). */
  SCIM_BEARER_TOKEN: z.string().default(""),
  /** smtp://host:port or smtps://user:password@host:465 (used when SMTP_HOST is empty) */
  SMTP_URL: z.string().default(""),
  SMTP_HOST: z.string().default(""),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_FROM: z.string().default("noreply@sabbora.localhost"),
  /** implicit TLS (usually port 465); needed for SMTP_USER/SMTP_PASSWORD */
  SMTP_SECURE: bool(false),
  SMTP_USER: z.string().default(""),
  SMTP_PASSWORD: z.string().default(""),
  AUDIT_WEBHOOK_URL: z.union([z.url(), z.literal("")]).default(""),

  ROOT_EMAIL: z.email(),
  ROOT_PASSWORD: z.string().default(""),
  ROOT_LOGIN_ENABLED: bool(true),
  ROOT_ALLOWED_IPS: csv,
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function getEnv(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid Sabbora configuration:\n${issues.join("\n")}`);
  }
  cached = parsed.data;
  return cached;
}

export const isSecureUrl = (url: string) => url.startsWith("https://");
