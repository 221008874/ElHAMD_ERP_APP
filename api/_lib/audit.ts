import type { DocumentReference, Transaction, WriteBatch } from 'firebase-admin/firestore';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

export interface AdminAuditEntry {
  action: string;
  resource: string;
  resourceId: string;
  userId: string;
  details: Record<string, unknown>;
}

/**
 * Admin-SDK audit logging.
 *
 * The client-side `AuditService` cannot be used from a Vercel function: the
 * handlers hold the service account, not a signed-in client, so the audit
 * entry must be written with the Admin SDK inside the same transaction as the
 * business write, otherwise a failure between the two leaves an unlogged
 * identity change.
 *
 * PII is deliberately excluded from `details`: `audit_logs` is readable by any
 * holder of `audit:read`, which is a wider audience than `users:read`. An
 * identity audit needs the role transition, not the user's email or phone.
 */
export function createAuditRef(): DocumentReference {
  return getFirestore().collection('audit_logs').doc();
}

export function auditEntryData(entry: AdminAuditEntry): Record<string, unknown> {
  return {
    action: entry.action,
    resource: entry.resource,
    resourceId: entry.resourceId,
    userId: entry.userId,
    userEmail: '',
    details: entry.details,
    timestamp: FieldValue.serverTimestamp(),
  };
}

export function writeAuditInTransaction(
  transaction: Transaction,
  ref: DocumentReference,
  entry: AdminAuditEntry,
): void {
  transaction.set(ref, auditEntryData(entry));
}

export function writeAuditInBatch(
  batch: WriteBatch,
  ref: DocumentReference,
  entry: AdminAuditEntry,
): void {
  batch.set(ref, auditEntryData(entry));
}
