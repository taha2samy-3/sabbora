"use server";
// Personal access tokens from the account page (ADR 0034).
import { revalidatePath } from "next/cache";
import { createApiToken, revokeApiToken, type TokenScope } from "../../lib/api-tokens.ts";
import { getDb } from "../../lib/db.ts";
import { requireUser } from "../../lib/session.ts";

export type NewTokenState = { token?: string; error?: string };

export async function createToken(_prev: NewTokenState, form: FormData): Promise<NewTokenState> {
  const { user } = await requireUser("/account");
  const scope: TokenScope = form.get("scope") === "read" ? "read" : "write";
  const ids = (key: string) =>
    form
      .getAll(key)
      .map((v) => String(v).trim())
      .filter(Boolean);
  const allowedSpaceIds = ids("allowedSpaceIds");
  const allowedCollectionIds = ids("allowedCollectionIds");
  const allowedSceneIds = ids("allowedSceneIds");
  try {
    const { token } = await createApiToken(getDb(), user.id, {
      name: String(form.get("name") ?? ""),
      scope,
      days: Number(form.get("days") ?? 30),
      allowedSpaceIds: allowedSpaceIds.length ? allowedSpaceIds : null,
      allowedCollectionIds: allowedCollectionIds.length ? allowedCollectionIds : null,
      allowedSceneIds: allowedSceneIds.length ? allowedSceneIds : null,
    });
    revalidatePath("/account");
    return { token };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function revokeToken(form: FormData) {
  const { user } = await requireUser("/account");
  await revokeApiToken(getDb(), user.id, String(form.get("id") ?? ""));
  revalidatePath("/account");
}
