import { type ActorType, type DbLike, schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";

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
  await db.insert(schema.auditLogs).values({
    id: newId("audit"),
    actorType: e.actorType,
    actorId: e.actorId ?? null,
    action: e.action,
    targetType: e.targetType,
    targetId: e.targetId,
    metadata: e.metadata ?? {},
    ip: e.ip ?? null,
  });
}
