import type { FastifyRequest } from 'fastify';
import type { DbOrTx } from '../db/client';
import { auditLog } from '../db/schema';

export interface AuditEntry {
  action: string;
  entityType?: string;
  entityId?: string | null;
  /** Never include secrets, one-time codes, tokens or full card numbers. */
  metadata?: Record<string, unknown>;
}

/** Writes an audit entry attributed to whoever made the request. */
export async function audit(db: DbOrTx, request: FastifyRequest | null, entry: AuditEntry): Promise<void> {
  const auth = request?.auth ?? null;
  await db.insert(auditLog).values({
    actorType: auth?.kind === 'staff' ? 'staff' : auth?.kind === 'portal' ? 'customer' : 'system',
    actorId: auth?.kind === 'staff' ? auth.staff.id : auth?.kind === 'portal' ? auth.portalUser.id : null,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    ip: request?.ip ?? null,
    requestId: request?.id ?? null,
    metadata: entry.metadata ?? {},
  });
}

/** Audit entry for system or webhook actions with no signed-in user. */
export async function auditSystem(
  db: DbOrTx,
  actorType: 'system' | 'stripe',
  entry: AuditEntry,
): Promise<void> {
  await db.insert(auditLog).values({
    actorType,
    actorId: null,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    metadata: entry.metadata ?? {},
  });
}
