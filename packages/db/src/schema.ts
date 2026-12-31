// Sabbora DB schema — Phase 0 subset of spec 04 §8.
// Tables are plural (`user` is reserved in Postgres). Later phases add groups, shares, scenes…
import { sql } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();

export type InstanceRole = "admin" | "member" | "guest";
export type UserStatus = "active" | "deactivated";
export type SpaceType = "personal" | "shared";
export type SpaceRole = "owner" | "editor" | "commenter" | "viewer";
export type PrincipalType = "user" | "group";
export type SessionKind = "user" | "root";
/** root sessions start as `totp-enroll` until TOTP is confirmed (spec 04 §4.2) */
export type SessionScope = "full" | "totp-enroll";
export type ActorType = "user" | "root" | "system";

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    avatarUrl: text("avatar_url"),
    instanceRole: text("instance_role").$type<InstanceRole>().notNull().default("member"),
    status: text("status").$type<UserStatus>().notNull().default("active"),
    createdAt: createdAt(),
    lastLoginAt: ts("last_login_at"),
    deactivatedAt: ts("deactivated_at"),
  },
  (t) => [index("users_email_idx").on(sql`lower(${t.email})`)],
);

/** A user is identified by (issuer, subject) — never by email (spec 04 §2.1). */
export const identities = pgTable(
  "identities",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    issuer: text("issuer").notNull(),
    subject: text("subject").notNull(),
    email: text("email"),
    groups: jsonb("groups").$type<string[]>().notNull().default([]),
    rawClaims: jsonb("raw_claims").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    lastLoginAt: ts("last_login_at"),
  },
  (t) => [
    uniqueIndex("identities_issuer_subject_uq").on(t.issuer, t.subject),
    index("identities_user_idx").on(t.userId),
  ],
);

/** Exactly one local break-glass account (spec 04 §4). */
export const rootAccounts = pgTable("root_accounts", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  passwordHash: text("password_hash"),
  bootstrapTokenHash: text("bootstrap_token_hash"),
  bootstrapExpiresAt: ts("bootstrap_expires_at"),
  totpSecretEnc: text("totp_secret_enc"),
  totpConfirmedAt: ts("totp_confirmed_at"),
  /** last accepted TOTP time-step — blocks code replay */
  totpLastCounter: integer("totp_last_counter"),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: ts("locked_until"),
  lastLoginAt: ts("last_login_at"),
  createdAt: createdAt(),
});

/** ADR 0014 — only sha256(token) is stored; the raw token lives in the cookie. */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    kind: text("kind").$type<SessionKind>().notNull(),
    scope: text("scope").$type<SessionScope>().notNull().default("full"),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    rootId: text("root_id").references(() => rootAccounts.id, { onDelete: "cascade" }),
    /** AES-256-GCM encrypted IdP tokens (user sessions only) */
    idpRefreshTokenEnc: text("idp_refresh_token_enc"),
    idpIdTokenEnc: text("idp_id_token_enc"),
    idpRefreshedAt: ts("idp_refreshed_at"),
    expiresAt: ts("expires_at").notNull(),
    idleExpiresAt: ts("idle_expires_at").notNull(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    revokedAt: ts("revoked_at"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("sessions_token_hash_uq").on(t.tokenHash),
    index("sessions_user_idx").on(t.userId),
  ],
);

/**
 * Personal access tokens (ADR 0034): an API or MCP client acts as the user, with the user's own
 * access on every board. Only a hash is stored; the token is shown once when it is made.
 */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    /** "read": look only · "write": also draw, edit and upload */
    scope: text("scope").$type<"read" | "write">().notNull(),
    /** the first characters, so people can tell their tokens apart */
    prefix: text("prefix").notNull(),
    /** Optional scope limits (null = unrestricted within user's own access). */
    allowedSpaceIds: jsonb("allowed_space_ids").$type<string[] | null>(),
    allowedCollectionIds: jsonb("allowed_collection_ids").$type<string[] | null>(),
    allowedSceneIds: jsonb("allowed_scene_ids").$type<string[] | null>(),
    expiresAt: ts("expires_at").notNull(),
    lastUsedAt: ts("last_used_at"),
    revokedAt: ts("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("api_tokens_hash_uq").on(t.tokenHash),
    index("api_tokens_user_idx").on(t.userId),
  ],
);

export const spaces = pgTable(
  "spaces",
  {
    id: text("id").primaryKey(),
    type: text("type").$type<SpaceType>().notNull(),
    name: text("name").notNull(),
    ownerUserId: text("owner_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    // one personal space per user (spec 04 §6.1)
    uniqueIndex("spaces_one_personal_per_user_uq")
      .on(t.ownerUserId)
      .where(sql`${t.type} = 'personal'`),
  ],
);

export const spaceMembers = pgTable(
  "space_members",
  {
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    principalType: text("principal_type").$type<PrincipalType>().notNull(),
    principalId: text("principal_id").notNull(),
    role: text("role").$type<SpaceRole>().notNull(),
    source: text("source").$type<"manual" | "idp">().notNull().default("manual"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.spaceId, t.principalType, t.principalId] }),
    index("space_members_principal_idx").on(t.principalType, t.principalId),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    actorType: text("actor_type").$type<ActorType>().notNull(),
    actorId: text("actor_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_logs_created_idx").on(t.createdAt)],
);

// ── Phase 1: folders, boards, files (spec 04 §8, PLAN §3) ──

/** Optional folder-level design rules inherited by boards and read by AI/MCP. */
export type FolderStyleDefaults = {
  colors?: Record<string, string>;
  font?: "hand" | "normal" | "code";
  dir?: "auto" | "ltr" | "rtl";
  look?: "hand-drawn" | "clean";
  gridSize?: number;
  scale?: { pxPerUnit: number; unit: string };
  naming?: string;
};

export type CollectionViewMode = "grid" | "book" | "table" | "cards" | "kanban";
export type SceneKind = "board" | "doc";

/** Folders inside a space. Nested via parentId. */
export const collections = pgTable(
  "collections",
  {
    id: text("id").primaryKey(),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    name: text("name").notNull(),
    rulesMd: text("rules_md"),
    styleDefaults: jsonb("style_defaults").$type<FolderStyleDefaults>().notNull().default({}),
    viewMode: text("view_mode").$type<CollectionViewMode>().notNull().default("grid"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [index("collections_space_parent_idx").on(t.spaceId, t.parentId)],
);

export type SceneData = {
  /** Excalidraw elements (non-deleted) */
  elements: unknown[];
  /** persisted subset of Excalidraw appState */
  appState: Record<string, unknown>;
  /** recently deleted elements, so a late save cannot bring them back (ADR 0031) */
  tombstones?: { id: string; version: number; versionNonce: number; at: number }[];
};

/** A board or Markdown doc (ADR 0045). `version` gives optimistic concurrency. */
export const scenes = pgTable(
  "scenes",
  {
    id: text("id").primaryKey(),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    collectionId: text("collection_id").references(() => collections.id, { onDelete: "set null" }),
    kind: text("kind").$type<SceneKind>().notNull().default("board"),
    title: text("title").notNull(),
    docMd: text("doc_md"),
    sortOrder: integer("sort_order").notNull().default(0),
    properties: jsonb("properties").$type<Record<string, unknown>>().notNull().default({}),
    data: jsonb("data").$type<SceneData>().notNull().default({ elements: [], appState: {} }),
    version: integer("version").notNull().default(1),
    thumbnailKey: text("thumbnail_key"),
    /** what each note color means on this board, e.g. { red: "Blocker" } (P1.16) */
    noteLegend: jsonb("note_legend").$type<Record<string, string>>().notNull().default({}),
    /** everyone signed in (not guests) gets this role (spec 04 §6.3 "General access") */
    generalAccess: text("general_access").$type<GeneralAccess>().notNull().default("restricted"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    index("scenes_space_collection_idx").on(t.spaceId, t.collectionId),
    index("scenes_title_idx").on(sql`lower(${t.title})`),
  ],
);

/** Binary files referenced by image elements. `id` is Excalidraw's fileId (content hash). */
export const sceneFiles = pgTable(
  "scene_files",
  {
    sceneId: text("scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    storageKey: text("storage_key").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.sceneId, t.id] })],
);

/**
 * Markdown notes on a board, each linked to zero or more of its elements (P1.13, ADR 0027).
 * Kept out of the scene JSON: notes are read and edited on their own, and later get comments,
 * mentions and search. Same access as the board.
 */
export const sceneNotes = pgTable(
  "scene_notes",
  {
    id: text("id").primaryKey(),
    sceneId: text("scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    /** Excalidraw element ids; links to deleted elements are kept and shown as missing */
    elementIds: jsonb("element_ids").$type<string[]>().notNull().default([]),
    /** Notes v2 (P1.16): writing direction, a palette color key (null = default), labels */
    dir: text("dir").$type<"auto" | "ltr" | "rtl">().notNull().default("auto"),
    color: text("color"),
    labels: jsonb("labels").$type<string[]>().notNull().default([]),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("scene_notes_scene_idx").on(t.sceneId, t.createdAt)],
);

// ── Comments (P3.4, plan 0001 step 2): threads pinned to a spot or an element, with replies ──
export const commentThreads = pgTable(
  "comment_threads",
  {
    id: text("id").primaryKey(),
    sceneId: text("scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    /** the element the pin follows; when it's gone the pin stays at x,y */
    elementId: text("element_id"),
    /** scene coordinates of the pin (relative to the element's top-left when elementId is set) */
    x: doublePrecision("x").notNull().default(0),
    y: doublePrecision("y").notNull().default(0),
    resolvedAt: ts("resolved_at"),
    resolvedBy: text("resolved_by").references(() => users.id, { onDelete: "set null" }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    /** the newest message: threads sort by it */
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("comment_threads_scene_idx").on(t.sceneId, t.updatedAt)],
);

export const comments = pgTable(
  "comments",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => commentThreads.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    /** user ids @mentioned in the body */
    mentions: jsonb("mentions").$type<string[]>().notNull().default([]),
    /** written by an AI assistant over MCP on the author's behalf */
    viaAi: boolean("via_ai").notNull().default(false),
    authorId: text("author_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    editedAt: ts("edited_at"),
  },
  (t) => [
    index("comments_thread_idx").on(t.threadId, t.createdAt),
    // Search (migration 0014): every arm of the comment search predicate is indexed.
    index("comments_body_tsv_idx").using("gin", sql`to_tsvector('simple', ${t.body})`),
    index("comments_body_trgm_idx").using("gin", t.body.op("gin_trgm_ops")),
    index("comments_body_norm_trgm_idx").using("gin", sql`sab_search_norm(${t.body}) gin_trgm_ops`),
  ],
);

// ── Phase 2: groups and sharing (spec 04 §6.2–6.5, ADR 0030) ──

export type GroupSource = "idp" | "local";
export type GeneralAccess = "restricted" | "viewer" | "commenter" | "editor";

/**
 * People grouped to share with. IdP groups mirror the `groups` claim (externalId = its value)
 * and are never edited here; local groups are made by members (ADR 0019).
 */
export const groups = pgTable(
  "groups",
  {
    id: text("id").primaryKey(),
    source: text("source").$type<GroupSource>().notNull(),
    externalId: text("external_id"),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    visibility: text("visibility").$type<"public" | "private">().notNull().default("public"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    uniqueIndex("groups_idp_external_uq").on(t.externalId).where(sql`${t.source} = 'idp'`),
    index("groups_name_idx").on(sql`lower(${t.name})`),
  ],
);

/** Members of a group: users, or (local groups only, one level) IdP groups. */
export const groupMembers = pgTable(
  "group_members",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    memberType: text("member_type").$type<PrincipalType>().notNull(),
    memberId: text("member_id").notNull(),
    role: text("role").$type<"manager" | "member">().notNull().default("member"),
    source: text("source").$type<"manual" | "idp">().notNull().default("manual"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.memberType, t.memberId] }),
    index("group_members_member_idx").on(t.memberType, t.memberId),
  ],
);

const shareColumns = {
  principalType: text("principal_type").$type<PrincipalType>().notNull(),
  principalId: text("principal_id").notNull(),
  role: text("role").$type<SpaceRole>().notNull(),
  grantedBy: text("granted_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
};

/** A board shared with a person or a group. Shares made by opening a share link keep its id. */
export const sceneShares = pgTable(
  "scene_shares",
  {
    sceneId: text("scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    ...shareColumns,
    linkId: text("link_id"),
    expiresAt: ts("expires_at"),
  },
  (t) => [
    primaryKey({ columns: [t.sceneId, t.principalType, t.principalId] }),
    index("scene_shares_principal_idx").on(t.principalType, t.principalId),
    index("scene_shares_link_idx").on(t.linkId),
  ],
);

/** A folder shared with a person or a group: inherited by everything inside it. */
export const collectionShares = pgTable(
  "collection_shares",
  {
    collectionId: text("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    ...shareColumns,
  },
  (t) => [
    primaryKey({ columns: [t.collectionId, t.principalType, t.principalId] }),
    index("collection_shares_principal_idx").on(t.principalType, t.principalId),
  ],
);

/** Share links (spec 04 §6.5): signed-in people only; only the token's hash is stored. */
export const shareLinks = pgTable(
  "share_links",
  {
    id: text("id").primaryKey(),
    sceneId: text("scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    role: text("role").$type<SpaceRole>().notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    revokedAt: ts("revoked_at"),
  },
  (t) => [
    uniqueIndex("share_links_token_uq").on(t.tokenHash),
    index("share_links_scene_idx").on(t.sceneId),
  ],
);

// ── AI Workspace, Checkpoints, Backlinks, FTS, and Templates ──

/** Checkpoints and version history snapshots for a board (P3.3 + AI rollback). */
export const sceneVersions = pgTable(
  "scene_versions",
  {
    id: text("id").primaryKey(),
    sceneId: text("scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    source: text("source").$type<"manual" | "auto" | "ai">().notNull().default("manual"),
    data: jsonb("data").$type<SceneData>().notNull(),
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("scene_versions_scene_created_idx").on(t.sceneId, t.createdAt)],
);

/** Extracted links between boards/elements/notes for fast backlinks and graph view. */
export const sceneLinks = pgTable(
  "scene_links",
  {
    id: text("id").primaryKey(),
    fromSceneId: text("from_scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    fromElementId: text("from_element_id"),
    toSceneId: text("to_scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    toElementId: text("to_element_id"),
    kind: text("kind").$type<"board" | "element" | "note">().notNull().default("board"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("scene_links_from_idx").on(t.fromSceneId),
    index("scene_links_to_idx").on(t.toSceneId),
  ],
);

/** Full-text search index (built-in Postgres `simple` config works for Arabic + English). */
export const sceneSearchIndex = pgTable(
  "scene_search_index",
  {
    sceneId: text("scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    itemKey: text("item_key").notNull(),
    elementId: text("element_id"),
    sourceKind: text("source_kind")
      .$type<"title" | "text" | "markdown" | "note" | "doc">()
      .notNull(),
    content: text("content").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.sceneId, t.itemKey] }),
    index("scene_search_tsv_idx").using("gin", sql`to_tsvector('simple', ${t.content})`),
    // Trigram indexes for ILIKE on raw and normalized (sab_search_norm, migration 0014) text.
    index("scene_search_content_trgm_idx").using("gin", t.content.op("gin_trgm_ops")),
    index("scene_search_norm_trgm_idx").using(
      "gin",
      sql`sab_search_norm(${t.content}) gin_trgm_ops`,
    ),
  ],
);

export type TemplateFile = { id: string; mimeType: string; size: number; storageKey: string };

/** Reusable board templates and element components (P3.5). */
export const templates = pgTable(
  "templates",
  {
    id: text("id").primaryKey(),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"template" | "component">().notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    data: jsonb("data")
      .$type<{
        elements: unknown[];
        appState?: Record<string, unknown>;
        /** images and Markdown pictures copied with the template (plan 0004 D3) */
        files?: TemplateFile[];
      }>()
      .notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("templates_space_kind_idx").on(t.spaceId, t.kind)],
);

/**
 * A person's Excalidraw library (ADR 0041): the items in the editor's Library panel, kept on
 * the server so they follow the person across browsers and the AI can use them over MCP.
 */
export const userLibraries = pgTable("user_libraries", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Excalidraw LibraryItem[] (id, status, elements, created, name) */
  items: jsonb("items").$type<Record<string, unknown>[]>().notNull().default([]),
  /** installed libraries: key → { name, url, catalogId, installedAt, itemIds } */
  sources: jsonb("sources").$type<Record<string, unknown>>().notNull().default({}),
  version: integer("version").notNull().default(0),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

// ── Phase 4A: Mention notifications & user bookmarks / saved Split workspaces ──

export type NotificationKind = "mention_comment" | "comment_reply" | "mention_doc" | "system";
export type BookmarkKind = "board" | "doc" | "folder" | "book" | "workspace";

/** In-app notifications (comment @mentions, doc @mentions, system events). */
export const notifications = pgTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    sceneId: text("scene_id").references(() => scenes.id, { onDelete: "cascade" }),
    kind: text("kind").$type<NotificationKind>().notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    url: text("url").notNull(),
    readAt: ts("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_read_created_idx").on(t.userId, t.readAt, t.createdAt)],
);

/** Personal bookmarks and saved Split View (Doc | Canvas) workspaces. */
export const bookmarks = pgTable(
  "bookmarks",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<BookmarkKind>().notNull(),
    targetId: text("target_id").notNull(),
    label: text("label").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("bookmarks_user_kind_target_uq").on(t.userId, t.kind, t.targetId),
    index("bookmarks_user_created_idx").on(t.userId, t.createdAt),
  ],
);

// ── Phase 4B: Workshop sessions/votes & public read-only embed tokens ──

/** Live workshop state (timer + voting) per board. */
export const workshopSessions = pgTable("workshop_sessions", {
  sceneId: text("scene_id")
    .primaryKey()
    .references(() => scenes.id, { onDelete: "cascade" }),
  timerDurationSec: integer("timer_duration_sec").notNull().default(300),
  timerEndsAt: ts("timer_ends_at"),
  timerRunning: boolean("timer_running").notNull().default(false),
  votingOpen: boolean("voting_open").notNull().default(false),
  votesPerUser: integer("votes_per_user").notNull().default(3),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** Per-user element votes inside a workshop session. */
export const workshopVotes = pgTable(
  "workshop_votes",
  {
    id: text("id").primaryKey(),
    sceneId: text("scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    elementId: text("element_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    count: integer("count").notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("workshop_votes_scene_el_user_uq").on(t.sceneId, t.elementId, t.userId),
    index("workshop_votes_scene_idx").on(t.sceneId),
  ],
);

/** Tokenized read-only iframe embeds (`/embed/[token]`); only sha256(token) is stored. */
export const embedLinks = pgTable(
  "embed_links",
  {
    id: text("id").primaryKey(),
    sceneId: text("scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    label: text("label").notNull().default("Embed"),
    allowedOrigins: jsonb("allowed_origins").$type<string[]>().notNull().default(["*"]),
    expiresAt: ts("expires_at"),
    revokedAt: ts("revoked_at"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("embed_links_token_hash_uq").on(t.tokenHash),
    index("embed_links_scene_idx").on(t.sceneId),
  ],
);

// ── Phase 5: PDF++ library, Smart Connections embeddings & Spaced Repetition ──

/** Reference PDFs stored in SeaweedFS with page-level deep-link annotations. */
export const pdfDocuments = pgTable(
  "pdf_documents",
  {
    id: text("id").primaryKey(),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    collectionId: text("collection_id").references(() => collections.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    storageKey: text("storage_key").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [index("pdf_documents_space_idx").on(t.spaceId)],
);

/** Page-level highlight/citation annotations on a reference PDF. */
export const pdfAnnotations = pgTable(
  "pdf_annotations",
  {
    id: text("id").primaryKey(),
    pdfId: text("pdf_id")
      .notNull()
      .references(() => pdfDocuments.id, { onDelete: "cascade" }),
    page: integer("page").notNull(),
    quote: text("quote").notNull().default(""),
    note: text("note").notNull().default(""),
    color: text("color").notNull().default("amber"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("pdf_annotations_pdf_page_idx").on(t.pdfId, t.page)],
);

/** Semantic vectors stored as double precision[] (works on stock Postgres 17 without pgvector). */
export const docEmbeddings = pgTable("doc_embeddings", {
  sceneId: text("scene_id")
    .primaryKey()
    .references(() => scenes.id, { onDelete: "cascade" }),
  model: text("model").notNull(),
  vector: doublePrecision("vector").array().notNull(),
  contentHash: text("content_hash").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** SM-2 spaced repetition flashcards extracted from `#review` docs. */
export const reviewCards = pgTable(
  "review_cards",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sceneId: text("scene_id").references(() => scenes.id, { onDelete: "cascade" }),
    front: text("front").notNull(),
    back: text("back").notNull(),
    easeFactor: doublePrecision("ease_factor").notNull().default(2.5),
    intervalDays: integer("interval_days").notNull().default(0),
    repetitions: integer("repetitions").notNull().default(0),
    dueAt: ts("due_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("review_cards_user_scene_front_uq").on(t.userId, t.sceneId, t.front),
    index("review_cards_user_due_idx").on(t.userId, t.dueAt),
  ],
);

// ── Phase 6: Living Git Sync & Shared Space Libraries ──

/** Bi-directional GitHub/GitLab binding for Docs/Boards (webhook secret stored AES-256-GCM encrypted). */
export const gitBindings = pgTable(
  "git_bindings",
  {
    id: text("id").primaryKey(),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    sceneId: text("scene_id")
      .notNull()
      .references(() => scenes.id, { onDelete: "cascade" }),
    repoUrl: text("repo_url").notNull(),
    branch: text("branch").notNull().default("main"),
    filePath: text("file_path").notNull(),
    secretEnc: text("secret_enc").notNull(),
    lastCommitSha: text("last_commit_sha"),
    lastSyncedAt: ts("last_synced_at"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("git_bindings_scene_idx").on(t.sceneId)],
);

/** Shared team Excalidraw component libraries scoped to a Space. */
export const spaceLibraries = pgTable("space_libraries", {
  spaceId: text("space_id")
    .primaryKey()
    .references(() => spaces.id, { onDelete: "cascade" }),
  items: jsonb("items").$type<Record<string, unknown>[]>().notNull().default([]),
  version: integer("version").notNull().default(0),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});
