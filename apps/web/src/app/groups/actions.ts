"use server";
import { revalidatePath } from "next/cache";
// Local groups (spec 04 §6.2, ADR 0019): create, members, delete.
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "../../lib/db.ts";
import {
  addGroupMember,
  createLocalGroup,
  deleteLocalGroup,
  removeGroupMember,
} from "../../lib/groups.ts";
import { HttpError } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";

const fail = (groupId: string | null, e: unknown) => {
  if (!(e instanceof HttpError)) throw e;
  redirect(`${groupId ? `/groups/${groupId}` : "/groups"}?error=${encodeURIComponent(e.message)}`);
};

export async function createGroup(form: FormData) {
  const input = z
    .object({
      name: z.string().trim().min(1).max(120),
      description: z.string().trim().max(500).default(""),
      visibility: z.enum(["public", "private"]).default("public"),
    })
    .safeParse(Object.fromEntries(form));
  if (!input.success) redirect("/groups?error=Give+the+group+a+name");
  const { user } = await requireUser();
  let id = "";
  try {
    id = await createLocalGroup(getDb(), user, input.data);
  } catch (e) {
    fail(null, e);
  }
  redirect(`/groups/${id}`);
}

const memberInput = z.object({
  groupId: z.string(),
  memberType: z.enum(["user", "group"]),
  memberId: z.string().min(1),
  role: z.enum(["manager", "member"]).default("member"),
});

export async function setMember(form: FormData) {
  const m = memberInput.parse(Object.fromEntries(form));
  const { user } = await requireUser();
  try {
    await addGroupMember(getDb(), user, m.groupId, { type: m.memberType, id: m.memberId }, m.role);
  } catch (e) {
    fail(m.groupId, e);
  }
  revalidatePath(`/groups/${m.groupId}`);
}

export async function removeMember(form: FormData) {
  const m = memberInput.omit({ role: true }).parse(Object.fromEntries(form));
  const { user } = await requireUser();
  try {
    await removeGroupMember(getDb(), user, m.groupId, { type: m.memberType, id: m.memberId });
  } catch (e) {
    fail(m.groupId, e);
  }
  revalidatePath(`/groups/${m.groupId}`);
}

export async function deleteGroup(form: FormData) {
  const { groupId } = z.object({ groupId: z.string() }).parse(Object.fromEntries(form));
  const { user } = await requireUser();
  try {
    await deleteLocalGroup(getDb(), user, groupId);
  } catch (e) {
    fail(groupId, e);
  }
  redirect("/groups");
}
