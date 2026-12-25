import { schema } from "@sabbora/db";
import { eq } from "drizzle-orm";
import { KeyRound } from "lucide-react";
import { listApiTokens } from "../../lib/api-tokens.ts";
import { getDb } from "../../lib/db.ts";
import { getEnv } from "../../lib/env.ts";
import { requireUser } from "../../lib/session.ts";
import {
  listBoardsWithLocation,
  listFoldersForActor,
  listSpacesForUser,
} from "../../lib/workspace-ops.ts";
import { AppHeader } from "../app-header.tsx";
import { Avatar, Badge, button, Card, Page, PageHeader } from "../ui.tsx";
import { revokeToken } from "./actions.ts";
import { NewToken } from "./tokens.tsx";

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "never");

export default async function AccountPage() {
  const { user } = await requireUser("/account");
  const [identity] = await getDb()
    .select({ groups: schema.identities.groups, issuer: schema.identities.issuer })
    .from(schema.identities)
    .where(eq(schema.identities.userId, user.id))
    .limit(1);
  const db = getDb();
  const [tokens, spaces, boards] = await Promise.all([
    listApiTokens(db, user.id),
    listSpacesForUser(db, user),
    listBoardsWithLocation(db, { user, scope: "read" }, { limit: 100 }),
  ]);
  const folderLists = await Promise.all(
    spaces.map(async (s) => {
      const label = s.type === "personal" ? "Personal space" : s.name;
      const rows = await listFoldersForActor(
        db,
        { user, scope: "read" },
        { spaceId: s.id, recursive: true },
      ).catch(() => []);
      return rows.map((f) => ({ id: f.id, label: f.path || f.name, detail: label }));
    }),
  );
  const folders = folderLists.flat();
  const env = getEnv();
  const mcpUrl = `${env.APP_URL}/api/mcp`;
  const expired = (d: Date | null) => d !== null && d.getTime() < Date.now();
  const scopeCount = (t: (typeof tokens)[number]) =>
    (t.allowedSpaceIds?.length ?? 0) +
    (t.allowedCollectionIds?.length ?? 0) +
    (t.allowedSceneIds?.length ?? 0);
  return (
    <>
      <AppHeader user={user} />
      <Page width="narrow">
        <PageHeader title="Account" description="Your profile comes from your company sign-in." />
        <Card>
          <div className="flex items-center gap-4">
            <Avatar name={user.name} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-semibold">{user.name}</h2>
              <p className="truncate text-sm text-stone-500">{user.email}</p>
            </div>
            <Badge tone={user.instanceRole === "admin" ? "amber" : "neutral"}>
              {user.instanceRole}
            </Badge>
          </div>
          <dl className="mt-5 grid grid-cols-[10rem_1fr] gap-y-2.5 border-t border-stone-100 pt-5 text-sm">
            <dt className="text-stone-500">Directory groups</dt>
            <dd className="flex flex-wrap gap-1.5">
              {identity?.groups.length
                ? identity.groups.map((g) => <Badge key={g}>{g}</Badge>)
                : "None"}
            </dd>
            <dt className="text-stone-500">Identity provider</dt>
            <dd className="break-all text-stone-700">{identity?.issuer}</dd>
          </dl>
        </Card>
        <Card>
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand-strong">
              <KeyRound className="h-[18px] w-[18px]" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold">Personal access tokens</h2>
              <p className="mt-0.5 text-sm text-stone-600">
                Let AI assistants and scripts use Sabbora over MCP at{" "}
                <code className="rounded bg-stone-100 px-1 py-0.5 text-xs">{mcpUrl}</code>. A token
                acts as you: it sees and changes only the boards you can.
              </p>
            </div>
          </div>
          <div className="mt-5">
            <NewToken
              maxDays={env.API_TOKEN_MAX_DAYS}
              mcpUrl={mcpUrl}
              spaces={spaces.map((s) => ({
                id: s.id,
                label: s.type === "personal" ? "Personal space" : s.name,
              }))}
              folders={folders}
              boards={boards.map((b) => ({
                id: b.id,
                label: b.title,
                detail: b.space,
              }))}
            />
          </div>
          <ul
            className="mt-5 divide-y divide-stone-100 border-t border-stone-100 text-sm"
            data-testid="token-list"
          >
            {tokens.map((t) => (
              <li
                key={t.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3"
                data-testid="token"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium text-stone-900">{t.name}</span>
                    <Badge tone={t.scope === "read" ? "neutral" : "brand"}>
                      {t.scope === "read" ? "Read only" : "Read and write"}
                    </Badge>
                    {scopeCount(t) > 0 && <Badge tone="amber">Scoped ({scopeCount(t)})</Badge>}
                    {expired(t.expiresAt) && <Badge tone="amber">Expired</Badge>}
                  </div>
                  <div className="mt-0.5 text-xs text-stone-500">
                    <code>{t.prefix}…</code> · expires {day(t.expiresAt)} · last used{" "}
                    {day(t.lastUsedAt)}
                  </div>
                </div>
                <form action={revokeToken}>
                  <input type="hidden" name="id" value={t.id} />
                  <button type="submit" className={button("danger", "sm")}>
                    Revoke
                  </button>
                </form>
              </li>
            ))}
            {tokens.length === 0 && <li className="py-4 text-stone-500">No tokens yet.</li>}
          </ul>
        </Card>
      </Page>
    </>
  );
}
