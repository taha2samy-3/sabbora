import { type ActorType, type DbLike, schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";
import { getEnv } from "./env.ts";
import { dispatchWorkerJob } from "./smtp-notify.ts";

export type AuditEvent = {
  actorType: ActorType;
  actorId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ip?: string | null;
};

export async function audit(db: DbLike, e: AuditEvent): Promise<void> {
  const id = newId("audit");
  await db.insert(schema.auditLogs).values({
    id,
    actorType: e.actorType,
    actorId: e.actorId ?? null,
    action: e.action,
    targetType: e.targetType,
    targetId: e.targetId,
    metadata: e.metadata ?? {},
    ip: e.ip ?? null,
  });
  const siemUrl = getEnv().AUDIT_WEBHOOK_URL;
  if (siemUrl) {
    void dispatchWorkerJob(
      {
        kind: "audit.siem",
        event: { id, ...e, createdAt: new Date().toISOString() },
      },
      { siemUrl },
    ).catch(() => undefined);
  }
}
