/**
 * Parent-document guards — the AUTHORITATIVE boundary for "this child may only
 * reference a document that exists, is usable, and has room left".
 *
 * ── Why this module exists ──────────────────────────────────────────────────
 * `firestore.rules` cannot help here. Across 4,000+ lines it calls `exists()`
 * EXACTLY ONCE (line 1625, for `roles/roleId`), and every "schema" validator in it
 * is shape-only — `isNonEmptyString(data.assetId)` proves the field is a non-empty
 * string, not that the asset exists. So a blind foreign key is invisible to every
 * enforcement layer in the system.
 *
 * The audit behind this found fifteen methods that write a parent id WITHOUT ever
 * reading the parent, including:
 *   - `QualityService.createInspection` — `referenceId` spans FIVE parent
 *     collections and none of them is read.
 *   - `QualityService.createNcr` — `goodsReceiptId` is the join key that
 *     `getOpenNcrsForGr` uses to BLOCK goods receipt posting. A typo lets
 *     defective stock through.
 *   - `MaintenanceService.createWorkOrder` — `assetId`, with no "already under
 *     maintenance" check, so two concurrent jobs are accepted and the second
 *     silently no-ops on the asset at start time.
 *
 * Nine further methods validated the parent OUTSIDE their write transaction and
 * re-checked nothing inside — a time-of-check-to-time-of-use window.
 *
 * ── Why it lives outside any service ────────────────────────────────────────
 * Pure/leaf by construction: the only import is the `TransactionContext` TYPE,
 * which is erased at compile time, so this module can create no import cycle.
 * Same reasoning as `journalValidation.ts` and `dateCompatibility.ts`.
 *
 * `requireActiveReference` moved here verbatim from `MasterDataService` so there
 * is ONE implementation of the master-reference check rather than a second copy
 * that drifts. `MasterDataService` re-exports it, so every existing importer is
 * unaffected.
 */
import type { TransactionContext } from './TransactionContext';

/** Normalise and validate a reference id, or throw. */
export function assertReferenceId(value: unknown, label: string): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) {
    throw new Error(`${label} is required`);
  }
  return id;
}

/**
 * A master-data reference must resolve to a live, non-deleted, active document.
 *
 * `isActive === false` is refused; an ABSENT `isActive` is treated as usable,
 * because several master collections only gained the field later and their
 * existing documents do not carry it. This asymmetry is deliberate and matches
 * `firestore.rules`' `isRoleUsable`, which is absent-equals-usable.
 */
export async function requireActiveReference(
  ctx: TransactionContext,
  collection: string,
  value: unknown,
  label: string,
): Promise<void> {
  const id = assertReferenceId(value, label);
  const snapshot = await ctx.get(ctx.docRef(collection, id));
  const data = snapshot.data() ?? {};
  if (!snapshot.exists() || data.deletedAt != null || data.isActive === false) {
    throw new Error(`Invalid ${label} reference: ${id}`);
  }
}

/**
 * Read a parent document inside the caller's transaction and return its data.
 *
 * Reading INSIDE the transaction is the point: a parent validated in a prior
 * non-transactional read can change before the write commits. The returned data
 * is the committed snapshot, so callers must derive every subsequent decision
 * from THIS value rather than from an earlier read.
 */
export async function readParent(
  ctx: TransactionContext,
  collection: string,
  value: unknown,
  label: string,
): Promise<Record<string, unknown>> {
  const id = assertReferenceId(value, label);
  const snapshot = await ctx.get(ctx.docRef(collection, id));
  if (!snapshot.exists()) {
    throw new Error(`${label} not found: ${id}`);
  }
  return (snapshot.data() ?? {}) as Record<string, unknown>;
}

/**
 * Resolve a parent and require it to be present, not soft-deleted and, when the
 * collection models activeness, active. This is the common "does this id mean
 * anything" guard.
 */
export async function assertParentExists(
  ctx: TransactionContext,
  collection: string,
  value: unknown,
  label: string,
  opts: { requireActive?: boolean } = {},
): Promise<Record<string, unknown>> {
  const data = await readParent(ctx, collection, value, label);
  assertNotDeleted(data, label);
  if (opts.requireActive && data.isActive === false) {
    throw new Error(`${label} is not active: ${String(value)}`);
  }
  return data;
}

/** A soft-deleted parent may not be referenced by a new child. */
export function assertNotDeleted(data: Record<string, unknown>, label: string): void {
  if (data.deletedAt != null) {
    throw new Error(`${label} is deleted and cannot be referenced`);
  }
}

/**
 * A parent must be in one of the states this action accepts.
 *
 * An ALLOW-list, not a deny-list, so a status added to the vocabulary later is
 * refused by default rather than silently permitted. This is the same contract
 * `PaymentService.assertInvoiceSettleable` already uses for invoice status.
 */
export function assertParentStatus(
  data: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
  field: string = 'status',
): void {
  const actual = data[field];
  if (typeof actual !== 'string' || actual === '') {
    throw new Error(`${label} has no ${field} and cannot be used for this action`);
  }
  if (!allowed.includes(actual)) {
    throw new Error(
      `${label} is in status '${actual}'; this action requires ${allowed.map((s) => `'${s}'`).join(' or ')}`,
    );
  }
}

/** Read a parent's status without throwing when it is absent. */
export function parentStatus(data: Record<string, unknown>, field: string = 'status'): string | null {
  const actual = data[field];
  return typeof actual === 'string' && actual !== '' ? actual : null;
}

/**
 * A child quantity/amount may not exceed what the parent has left.
 *
 * Uses the project's 0.005 tolerance so sub-cent currency rounding still posts.
 * `parentRemaining` is read INSIDE the transaction by the caller; passing a
 * stale baseline here is exactly the race this module exists to close.
 */
export function assertChildWithinParent(
  childValue: number,
  parentRemaining: number,
  label: string,
  tolerance = 0.005,
): void {
  if (!Number.isFinite(childValue)) {
    throw new Error(`${label} must be a finite number`);
  }
  if (!Number.isFinite(parentRemaining)) {
    throw new Error(`${label}: the source document has no valid remaining amount`);
  }
  if (childValue - parentRemaining > tolerance) {
    throw new Error(`${label} exceeds the remaining amount on its source document`);
  }
}

/**
 * A parent may not already carry this child.
 *
 * The duplicate-prevention primitive: two approved payroll runs for one period,
 * one serial assigned to two orders, two inspections on one goods receipt, two
 * open work orders on one asset. Each of those doubles a stock movement or a
 * journal, and none is caught by the rules.
 */
export function assertNoExistingClaim<T>(
  existing: readonly T[],
  predicate: (row: T) => boolean,
  label: string,
): void {
  if (existing.some(predicate)) {
    throw new Error(label);
  }
}