import type { PoolClient } from 'pg';
import { pool } from '../db/pool.js';
import type { UserRole } from '../types/hono.js';

export interface AuditEntry {
  clinicId: string;
  actorId: string | null;
  actorRole: UserRole;
  entityType: 'doctor' | 'patient' | 'medicine' | 'template' | 'prescription';
  entityId: string | null;
  action: string;
  metadata?: Record<string, unknown>;
}

/**
 * Records an immutable operational audit log entry.
 * Callers must pass only non-PHI metadata (IDs, reference codes, status transitions).
 */
export async function recordAuditLog(entry: AuditEntry, client?: PoolClient): Promise<void> {
  const executor = client ?? pool;
  await executor.query(
    `INSERT INTO audit_logs (clinic_id, actor_id, actor_role, entity_type, entity_id, action, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      entry.clinicId,
      entry.actorId,
      entry.actorRole,
      entry.entityType,
      entry.entityId,
      entry.action,
      JSON.stringify(entry.metadata ?? {}),
    ]
  );
}
