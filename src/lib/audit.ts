import type { AppDb } from "@/db";
import { auditLogs } from "@/db/schema";

export async function writeAuditLog(
  db: AppDb,
  entry: {
    actorType: "USER" | "ADMIN" | "SYSTEM";
    actorId?: string | null;
    actorLabel: string;
    action: string;
    entityType: string;
    entityId?: string | null;
    beforeJson?: unknown;
    afterJson?: unknown;
    ip?: string | null;
  }
): Promise<void> {
  await db.insert(auditLogs).values({
    actorType: entry.actorType,
    actorId: entry.actorId ?? null,
    actorLabel: entry.actorLabel,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    beforeJson: entry.beforeJson ?? null,
    afterJson: entry.afterJson ?? null,
    ip: entry.ip ?? null,
  });
}
