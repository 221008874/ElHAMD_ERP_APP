// Backfill `bomSnapshot` onto IN-FLIGHT production orders.
//
// Why this exists
// ---------------
// A production order used to store only `bomId`, and that was not a cost basis.
// The BOM document is mutable in place — `BomRevisionService.approveRevision`
// overwrites `items`/`totalCost` on it — and the previous costing policy
// additionally re-read `Product.costPrice` on every completion. So an open order
// could be silently re-priced by a change it never saw:
//
//   PGPR     BOM 550, master 250 -> booked 250
//   cocoa    BOM 490, master 510 -> booked 510
//   glycerin BOM   0, master 250 -> booked 250  (overrode a declared free line)
//
// None of those were BOM edits, so none appeared anywhere the user could see or
// approve. The cost simply changed under an unchanged formula.
//
// `MaterialCostingService` is now snapshot-authoritative and
// `ProductionService.createProductionOrder` writes a frozen `bomSnapshot` at
// creation. This script brings the ORDERS THAT PREDATE THAT onto the same footing.
//
// Scope — deliberately narrow
// --------------------------
//   INCLUDED: pending, approved, processing, partially_completed
//   EXCLUDED: completed, cancelled
//
// A completed order's material issue is already posted to the ledger and its cost
// keys are frozen by `firestore.rules`; rewriting its basis would be a historical
// ledger rewrite, not a migration. A cancelled order never consumed material.
//
// THIS IS NOT HISTORICAL RECONSTRUCTION
// -------------------------------------
// It copies the CURRENT BOM, which is what those orders were already costing at
// today under the old policy. The true historical figures are UNRECOVERABLE,
// because no order ever recorded them. This establishes a stable basis once, from
// the current state — it does not and cannot restore what was true at raise time.
// Every snapshot written here is stamped with the run's own time, so a snapshot
// from this script is distinguishable from one taken at order creation.
//
// Safety properties
// -----------------
//   - IDEMPOTENT: an order that already has a snapshot is SKIPPED, never
//     overwritten. A rerun is a no-op.
//   - BOUNDED: `--limit` caps writes per run; `--status` narrows the scan.
//   - AUDITABLE: `--dry-run` is the default-safe path; every decision is logged
//     per order and summarised at the end.
//   - VALIDATED: each snapshot's items pass the same boundary `createBom` uses, so
//     an unpriced line aborts that order instead of freezing a bad basis.
//   - RULES-GATED: `firestore.rules` allows exactly one narrow branch that attaches
//     a snapshot to an order that has none and is not terminal, with `hasOnly(['bomSnapshot','updatedAt'])`
//     so this path cannot smuggle any other field change. Admin SDK writes bypass
//     rules, so the script holds itself to the same scope in code.
//   - TRANSACTIONAL: each write re-reads the order inside a Firestore transaction,
//     confirming the status is still in-flight and the snapshot is still absent
//     before committing. Concurrent runs or out-of-band edits cannot corrupt a
//     basis.
//   - RETRIES: transient Firestore failures (aborted, unavailable,
//     deadline-exceeded) are retried with bounded exponential backoff.
//   - LOCKED: a best-effort migration lock prevents two backfill runs from
//     overlapping.
//
// Modelled on scripts/backfill-role-isactive.ts: same credential resolution order,
// same --dry-run convention, same "would write"/"unchanged" logging.
//
// This script has NOT been executed against production. Run it yourself:
//   node --experimental-strip-types scripts/backfill-production-order-bom-snapshots.ts --dry-run
//   node --experimental-strip-types scripts/backfill-production-order-bom-snapshots.ts --limit 50
//   node --experimental-strip-types scripts/backfill-production-order-bom-snapshots.ts   # all
import { readFileSync } from 'node:fs';
import {
  cert,
  getApps,
  initializeApp,
  type ServiceAccount,
} from 'firebase-admin/app';
import {
  getFirestore,
  type Firestore,
  FieldValue,
  Timestamp,
  doc,
  query,
  orderBy,
  limit,
  startAfter,
  where,
  getDocs,
  runTransaction,
  getDoc,
  type DocumentReference,
  type DocumentSnapshot,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';

const ORDERS = 'production_orders';
const BOMS = 'boms';
const DEFAULT_PROJECT = 'elhamd-erp-b755a';
const PAGE_SIZE = 500;
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 1000;
const LOCK_COLLECTION = '_migration_locks';
const LOCK_DOC = 'backfill-production-order-bom-snapshots';
const LEASE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const HEARTBEAT_MARGIN_MS = 60 * 1000; // renew when within 1 minute of expiry

/** Exactly the statuses `firestore.rules` will accept a backfill on. */
const IN_FLIGHT_STATUSES = ['pending', 'approved', 'processing', 'partially_completed'] as const;
type InFlightStatus = (typeof IN_FLIGHT_STATUSES)[number];

/** Statuses that are terminal for costing. Never touched, asserted at runtime. */
const TERMINAL_STATUSES = ['completed', 'cancelled'] as const;

interface LockDoc {
  ownerToken: string;
  pid: number;
  acquiredAt: Timestamp;
  leaseExpiresAt: Timestamp;
  startedAt: string;
}

function generateOwnerToken(): string {
  const suffix = (Math.random() * 0x100000000).toString(16).padStart(8, '0');
  return `backfill-${process.pid}-${Date.now()}-${suffix}`;
}

/** Firestore error codes that are transient and safe to retry. */
const TRANSIENT_ERROR_CODES = [
  'aborted',
  'unavailable',
  'deadline-exceeded',
  'internal',
  'unknown',
] as const;

interface BomItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unit: string;
  unitCost: number;
  wastePercentage?: number;
}

type Decision =
  | { kind: 'write'; snapshot: Record<string, unknown> }
  | { kind: 'skip'; reason: string; status?: string };

interface OrderRecord {
  id: string;
  data: Record<string, unknown>;
  ref: DocumentReference;
}

interface BackfillReport {
  environment: string;
  projectId: string;
  startedAt: string;
  completedAt: string;
  dryRun: boolean;
  totalScanned: number;
  totalWritten: number;
  totalSkipped: number;
  totalFailed: number;
  limit?: number;
  statusFilter?: string;
  maxScanned?: number;
  skippedByReason: Record<string, number>;
  skippedOrders: Array<{ orderId: string; reason: string; status?: string }>;
  failedOrders: Array<{ orderId: string; error: string }>;
  lockAcquired: boolean;
  pagesProcessed: number;
}

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag);
  if (index === -1) return null;
  return process.argv[index + 1] ?? null;
}

const WRITE_MODE = process.argv.includes('--write') || process.argv.includes('--execute');
const DRY_RUN = !WRITE_MODE;
const LIMIT = Number(argValue('--limit') ?? '0') || 0;
const STATUS_FILTER = argValue('--status');
const MAX_SCANNED = Number(argValue('--max-scanned') ?? '0') || 0;

function projectId(): string {
  return argValue('--project') ?? process.env.FIREBASE_PROJECT_ID ?? DEFAULT_PROJECT;
}

function initialize(): Firestore {
  if (getApps().length) return getFirestore();

  const inline = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (inline) {
    const parsed = JSON.parse(inline) as ServiceAccount;
    initializeApp({ credential: cert(parsed), projectId: argValue('--project') ?? parsed.project_id });
    return getFirestore();
  }

  const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (keyFile) {
    const parsed = JSON.parse(readFileSync(keyFile, 'utf-8')) as ServiceAccount;
    initializeApp({ credential: cert(parsed), projectId: argValue('--project') ?? parsed.project_id });
    return getFirestore();
  }

  initializeApp({ projectId: projectId() });
  return getFirestore();
}

/**
 * The BOM content boundary, mirrored from `ProductionService.normalizeBomItems`.
 *
 * Duplicated deliberately rather than imported: this script runs under
 * `node --experimental-strip-types` against `firebase-admin`, outside the Vite
 * build, and `ProductionService` reaches `src/lib/firebase.ts`, which constructs a
 * CLIENT Firestore app at import time. Importing it would both break the script
 * and open a second app against the same project.
 *
 * The rule is unchanged: a MISSING or negative cost is refused; an explicit `0` is
 * legal, because a free or internally-supplied component is a real business value
 * and collapsing it into "unpriced" is the exact defect this whole change exists
 * to remove.
 */
function validateItems(items: unknown): BomItem[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('BOM must contain at least one component line');
  }
  return items.map((raw, index) => {
    const item = (raw ?? {}) as Partial<BomItem>;
    const label = item.productName || item.productCode || `line ${index + 1}`;
    if (typeof item.productId !== 'string' || item.productId === '') {
      throw new Error(`BOM line ${index + 1} (${label}): a component product is required`);
    }
    if (typeof item.quantity !== 'number' || !Number.isFinite(item.quantity) || item.quantity <= 0) {
      throw new Error(`BOM line ${index + 1} (${label}): quantity must be a positive finite number`);
    }
    if (item.unitCost === undefined || item.unitCost === null) {
      throw new Error(
        `BOM line ${index + 1} (${label}): a unit cost is required. `
        + 'Enter the cost, or 0 if the component is genuinely free.',
      );
    }
    if (typeof item.unitCost !== 'number' || !Number.isFinite(item.unitCost) || item.unitCost < 0) {
      throw new Error(`BOM line ${index + 1} (${label}): unit cost must be a non-negative finite number`);
    }
    return item as BomItem;
  });
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Mirrors `ProductionService.bomTotalCost`: waste-inclusive, rounded, finite. */
function bomTotalCost(items: BomItem[]): number {
  const total = round2(
    items.reduce((sum, item) => sum + item.unitCost * item.quantity * (1 + (item.wastePercentage ?? 0) / 100), 0),
  );
  if (!Number.isFinite(total)) {
    throw new Error('BOM total cost is not a finite number');
  }
  return total;
}

/**
 * Decide what to do with one order. Pure, so it is unit-testable without Firestore
 * and so every branch is auditable in isolation.
 */
export function decideForOrder(
  data: Record<string, unknown>,
  bom: Record<string, unknown> | null,
  bomId: string,
  now: Timestamp,
): Decision {
  const status = typeof data.status === 'string' ? data.status : '';

  // Terminal orders are out of scope. This is asserted rather than assumed: a
  // completed order's cost is posted and frozen, and a cancelled order never
  // consumed material.
  if ((TERMINAL_STATUSES as readonly string[]).includes(status)) {
    return { kind: 'skip', reason: `status ${status} is terminal — posted/settled cost left untouched`, status };
  }
  if (!IN_FLIGHT_STATUSES.includes(status as InFlightStatus)) {
    return { kind: 'skip', reason: `status "${status}" is not an in-flight status`, status };
  }

  // Idempotence. An existing snapshot is never overwritten — a rerun is a no-op,
  // and a genuinely different basis is a decision for a human, not a script.
  if (data.bomSnapshot !== undefined && data.bomSnapshot !== null) {
    return { kind: 'skip', reason: 'already has a bomSnapshot — never overwritten', status };
  }

  // An order with no `bomId` is malformed. The caller never resolves a BOM for it
  // in practice, so this is defence against a hand-edited document: writing a
  // basis that claims to belong to an unnamed BOM would be worse than skipping.
  if (typeof data.bomId !== 'string' || data.bomId === '') {
    return { kind: 'skip', reason: 'order has no bomId — nothing to snapshot', status };
  }

  if (!bom) {
    return { kind: 'skip', reason: `BOM ${bomId} not found — cannot establish a basis`, status };
  }

  try {
    const items = validateItems(bom.items);
    return {
      kind: 'write',
      snapshot: {
        bomId: typeof bom.id === 'string' && bom.id !== '' ? bom.id : bomId,
        bomName: String(bom.name ?? ''),
        bomVersion: String(bom.version ?? ''),
        items,
        totalCost: bomTotalCost(items),
        snapshottedAt: now,
      },
    };
  } catch (err) {
    // Refusing to freeze a bad basis is the point: an unpriced line must abort
    // completion, so freezing one here would only defer the same failure.
    return {
      kind: 'skip',
      reason: `BOM ${bomId} is not a usable cost basis: ${err instanceof Error ? err.message : String(err)}`,
      status,
    };
  }
}

/**
 * Run an async function with bounded exponential backoff for transient Firestore
 * failures. Non-transient errors are re-thrown immediately. When retries are
 * exhausted, the last error is re-thrown.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: { maxRetries?: number; baseDelayMs?: number } = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? BASE_DELAY_MS;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const code = (err as { code?: string })?.code;
      const isTransient =
        code != null && TRANSIENT_ERROR_CODES.includes(code as (typeof TRANSIENT_ERROR_CODES)[number]);

      if (!isTransient || attempt === maxRetries) {
        throw err;
      }

      const delayMs = baseDelayMs * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError;
}

/**
 * Result of a lock acquisition attempt. Contention and stale-takeover are
 * normal outcomes (not errors); only transient/network failures throw.
 */
export interface LockResult {
  acquired: boolean;
  reason: 'acquired' | 'contention' | 'stale-takeover';
}

/**
 * Best-effort migration lock with per-run ownership. Acquires a document in
 * `_migration_locks` with a unique owner token, a lease TTL, and a timestamp.
 * Returns false if another run holds a fresh lock (contention) or if a stale
 * lock is taken over. Throws on transient/network failure after retries.
 *
 * Ownership is proven by `ownerToken`, not PID. A stale lock (lease expired)
 * may be overwritten so a crashed run cannot block future runs forever, but
 * only after the lease TTL has elapsed — not merely after STALE_LOCK_MS of
 * wall-clock silence. STALE_LOCK_MS is the hard ceiling; LEASE_TTL_MS is the
 * soft renewal window enforced by the heartbeat.
 */
export async function acquireLock(
  db: Firestore,
  ownerToken: string,
): Promise<LockResult> {
  const lockRef = doc(db, LOCK_COLLECTION, LOCK_DOC);
  return withRetry(() =>
    runTransaction(db, async (transaction) => {
      const snap = await transaction.get(lockRef);
      const now = Timestamp.now();

      if (snap.exists()) {
        const data = snap.data() as LockDoc | undefined;
        const leaseExpiresAt = data?.leaseExpiresAt;
        const isExpired =
          !leaseExpiresAt ||
          typeof leaseExpiresAt.toMillis !== 'function' ||
          now.toMillis() >= leaseExpiresAt.toMillis();

        if (!isExpired) {
          if (data?.ownerToken === ownerToken) {
            // Re-acquiring our own lock: renew the lease in place.
            transaction.set(
              lockRef,
              { ...data, acquiredAt: now, leaseExpiresAt: Timestamp.fromMillis(now.toMillis() + LEASE_TTL_MS) },
              { merge: true },
            );
            return { acquired: true, reason: 'acquired' };
          }
          return { acquired: false, reason: 'contention' }; // held by another live run
        }

        // Stale lock — overwrite. The previous run's lease has expired.
        transaction.set(lockRef, {
          ownerToken,
          pid: process.pid,
          acquiredAt: now,
          leaseExpiresAt: Timestamp.fromMillis(now.toMillis() + LEASE_TTL_MS),
          startedAt: new Date().toISOString(),
        });
        return { acquired: true, reason: 'stale-takeover' };
      }

      transaction.set(lockRef, {
        ownerToken,
        pid: process.pid,
        acquiredAt: now,
        leaseExpiresAt: Timestamp.fromMillis(now.toMillis() + LEASE_TTL_MS),
        startedAt: new Date().toISOString(),
      });
      return { acquired: true, reason: 'acquired' };
    }),
  );
}

/** Release the migration lock transactionally, only when the stored owner token matches. */
export async function releaseLock(db: Firestore, ownerToken: string): Promise<void> {
  const lockRef = doc(db, LOCK_COLLECTION, LOCK_DOC);
  await withRetry(() =>
    runTransaction(db, async (transaction) => {
      const snap = await transaction.get(lockRef);
      if (snap.exists()) {
        const data = snap.data() as LockDoc | undefined;
        if (data?.ownerToken === ownerToken) {
          transaction.delete(lockRef);
        }
        // Not our lock: leave it for the current owner.
      }
    }),
  );
}

/**
 * Renew the lease on the lock. Returns false if ownership was lost (lock gone
 * or held by another token). Throws on transient/network failure after
 * retries are exhausted. Called by the heartbeat to keep a long run from
 * going stale, and as a fencing check before each order write.
 */
export async function renewLease(db: Firestore, ownerToken: string): Promise<boolean> {
  const lockRef = doc(db, LOCK_COLLECTION, LOCK_DOC);
  return withRetry(() =>
    runTransaction(db, async (transaction) => {
      const snap = await transaction.get(lockRef);
      if (!snap.exists()) return false;
      const data = snap.data() as LockDoc | undefined;
      if (data?.ownerToken !== ownerToken) return false; // ownership lost
      const now = Timestamp.now();
      transaction.set(
        lockRef,
        { ...data, acquiredAt: now, leaseExpiresAt: Timestamp.fromMillis(now.toMillis() + LEASE_TTL_MS) },
        { merge: true },
      );
      return true;
    }),
  );
}

/**
 * Quick fencing check: do we still hold a valid lease? Read-only, no writes.
 * Returns false if the lock is gone, held by another token, or expired.
 */
export async function checkLockHeld(db: Firestore, ownerToken: string): Promise<boolean> {
  const lockRef = doc(db, LOCK_COLLECTION, LOCK_DOC);
  const snap = await withRetry(() => getDoc(lockRef));
  if (!snap.exists()) return false;
  const data = snap.data() as LockDoc | undefined;
  if (data?.ownerToken !== ownerToken) return false;
  const leaseExpiresAt = data?.leaseExpiresAt;
  const now = Timestamp.now();
  return (
    leaseExpiresAt != null &&
    typeof leaseExpiresAt.toMillis === 'function' &&
    now.toMillis() < leaseExpiresAt.toMillis()
  );
}

/**
 * Fetch one page of production orders using cursor-based pagination.
 * Orders are sorted by document name (__name__) for a stable, unique cursor.
 */
export async function fetchOrderPage(
  db: Firestore,
  cursor: DocumentSnapshot | null,
  statusFilter: string | null,
): Promise<{ orders: OrderRecord[]; lastDoc: QueryDocumentSnapshot | null }> {
  const constraints: unknown[] = [orderBy('__name__'), limit(PAGE_SIZE)];
  if (statusFilter) {
    constraints.unshift(where('status', '==', statusFilter));
  }
  if (cursor) {
    constraints.push(startAfter(cursor));
  }

  const q = query(db.collection(ORDERS), ...constraints);
  const snapshot = await getDocs(q as unknown as Parameters<typeof getDocs>[0]);
  const orders: OrderRecord[] = snapshot.docs.map((d) => ({
    id: d.id,
    data: d.data() ?? {},
    ref: d.ref,
  }));
  const lastDoc = snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
  return { orders, lastDoc };
}

/**
 * Process a single order inside a Firestore transaction. Re-reads the order and
 * its referenced BOM transactionally, revalidates status and snapshot absence,
 * and writes the snapshot only if all checks still pass. This prevents TOCTOU
 * races where an order's status or snapshot changed between the initial scan and
 * the write.
 */
export async function processOrder(
  db: Firestore,
  orderRef: DocumentReference,
  now: Timestamp,
  dryRun: boolean,
  ownerToken: string | null,
): Promise<{ kind: 'written' | 'skipped' | 'failed'; reason?: string; status?: string; error?: string }> {
  return withRetry(async () => {
    return await runTransaction(db, async (transaction) => {
      // Fencing: validate lock ownership and lease INSIDE this transaction.
      // This closes the TOCTOU gap between external fencing and order write.
      // If another process takes over the lease at any point, this transaction
      // re-reads the lock and aborts without writing.
      if (!dryRun && ownerToken) {
        const lockRef = doc(db, LOCK_COLLECTION, LOCK_DOC);
        const lockSnap = await transaction.get(lockRef);
        if (!lockSnap.exists()) {
          return { kind: 'skipped' as const, reason: 'lock not held — ownership lost' };
        }
        const lockData = lockSnap.data() as LockDoc | undefined;
        if (lockData?.ownerToken !== ownerToken) {
          return { kind: 'skipped' as const, reason: 'lock owner mismatch — ownership lost' };
        }
        const leaseExpiresAt = lockData?.leaseExpiresAt;
        if (
          !leaseExpiresAt ||
          typeof leaseExpiresAt.toMillis !== 'function' ||
          Timestamp.now().toMillis() >= leaseExpiresAt.toMillis()
        ) {
          return { kind: 'skipped' as const, reason: 'lease expired — ownership lost' };
        }
      }

      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists()) {
        return { kind: 'skipped' as const, reason: 'order not found' };
      }

      const data = (orderSnap.data() ?? {}) as Record<string, unknown>;
      const status = typeof data.status === 'string' ? data.status : '';

      // Revalidate: terminal or non-in-flight status
      if ((TERMINAL_STATUSES as readonly string[]).includes(status)) {
        return { kind: 'skipped' as const, reason: `status ${status} is terminal — posted/settled cost left untouched`, status };
      }
      if (!IN_FLIGHT_STATUSES.includes(status as InFlightStatus)) {
        return { kind: 'skipped' as const, reason: `status "${status}" is not an in-flight status`, status };
      }

      // Revalidate: snapshot still absent
      if (data.bomSnapshot !== undefined && data.bomSnapshot !== null) {
        return { kind: 'skipped' as const, reason: 'already has a bomSnapshot — never overwritten', status };
      }

      const bomId = typeof data.bomId === 'string' ? data.bomId : '';
      if (typeof data.bomId !== 'string' || data.bomId === '') {
        return { kind: 'skipped' as const, reason: 'order has no bomId — nothing to snapshot', status };
      }

      const bomRef = doc(db, BOMS, bomId);
      const bomSnap = await transaction.get(bomRef);
      if (!bomSnap.exists()) {
        return { kind: 'skipped' as const, reason: `BOM ${bomId} not found — cannot establish a basis`, status };
      }

      const bomData = bomSnap.data() as Record<string, unknown>;

      // Re-run the pure decision logic against transactionally-read data
      const decision = decideForOrder(data, bomData, bomId, now);
      if (decision.kind === 'skip') {
        return { kind: 'skipped' as const, reason: decision.reason, status };
      }

      if (dryRun) {
        const summary = `${decision.snapshot.bomName} v${decision.snapshot.bomVersion} @ ${decision.snapshot.totalCost}`;
        return { kind: 'skipped' as const, reason: `dry run: would write ${orderRef.id} (${summary})`, status };
      }

      // Write ONLY bomSnapshot + updatedAt inside the transaction
      transaction.set(
        orderRef,
        { bomSnapshot: decision.snapshot, updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
      );
      return { kind: 'written' as const, reason: decision.snapshot.bomName, status };
    });
  });
}

/**
 * Run the full backfill: paginate through orders, process each transactionally,
 * collect a structured report.
 */
export async function backfill(
  db: Firestore,
  options: { dryRun?: boolean; limit?: number; statusFilter?: string | null; maxScanned?: number } = {},
): Promise<BackfillReport> {
  const dryRun = options.dryRun ?? DRY_RUN;
  const limit = options.limit ?? LIMIT;
  const statusFilter = options.statusFilter ?? STATUS_FILTER ?? null;
  const maxScanned = options.maxScanned ?? MAX_SCANNED;

  const startedAt = new Date().toISOString();
  const project = projectId();

  let ownerToken: string | null = null;
  let lockAcquired = false;
  let lockLost = false;
  let leaseExpiresAt: number | null = null;
  let lockAcquireError: string | null = null;

  const report: BackfillReport = {
    environment: process.env.NODE_ENV ?? 'production',
    projectId: project,
    startedAt,
    completedAt: '',
    dryRun,
    totalScanned: 0,
    totalWritten: 0,
    totalSkipped: 0,
    totalFailed: 0,
    ...(limit ? { limit } : {}),
    ...(statusFilter ? { statusFilter } : {}),
    ...(maxScanned ? { maxScanned } : {}),
    skippedByReason: {},
    skippedOrders: [],
    failedOrders: [],
    lockAcquired: false,
    pagesProcessed: 0,
  };

  if (!dryRun) {
    ownerToken = generateOwnerToken();
    try {
      const result = await acquireLock(db, ownerToken);
      lockAcquired = result.acquired;
      if (!lockAcquired) {
        report.completedAt = new Date().toISOString();
        report.lockAcquired = false;
        console.log(
          `Another backfill run holds the migration lock (${result.reason}). Exiting.`,
        );
        return report;
      }
      leaseExpiresAt = Date.now() + LEASE_TTL_MS;
    } catch (err) {
      lockAcquireError = err instanceof Error ? err.message : String(err);
      report.completedAt = new Date().toISOString();
      report.lockAcquired = false;
      console.error(
        `Failed to acquire migration lock: ${lockAcquireError}. Exiting.`,
      );
      return report;
    }
  }

  try {
    let cursor: DocumentSnapshot | null = null;
    let written = 0;
    let skipped = 0;
    let failed = 0;
    const skippedByReason: Record<string, number> = {};
    const skippedOrders: Array<{ orderId: string; reason: string; status?: string }> = [];
    const failedOrders: Array<{ orderId: string; error: string }> = [];
    let pagesProcessed = 0;
    let totalScanned = 0;

    do {
      pagesProcessed += 1;

      // Heartbeat/fencing: renew the lease when nearing expiry before the next page.
      if (!dryRun && ownerToken && leaseExpiresAt != null) {
        if (Date.now() >= leaseExpiresAt - HEARTBEAT_MARGIN_MS) {
          const renewed = await renewLease(db, ownerToken);
          if (!renewed) {
            lockLost = true;
            break;
          }
          leaseExpiresAt = Date.now() + LEASE_TTL_MS;
        }
      }

      const { orders, lastDoc } = await withRetry(() => fetchOrderPage(db, cursor, statusFilter));
      totalScanned += orders.length;
      cursor = lastDoc ? lastDoc : null;

      // Max-scanned cap: bounds total orders examined, not just writes.
      if (maxScanned > 0 && totalScanned >= maxScanned) {
        console.log(`  ... max-scanned of ${maxScanned} reached, stopping`);
        break;
      }

      for (const order of orders) {
        if (limit > 0 && written >= limit) {
          console.log(`  ... limit of ${limit} reached, stopping (rerun to continue)`);
          break;
        }

        // Fencing: re-verify lock ownership before processing each order.
        // A run that lost its lease must abort before committing any write.
        if (!dryRun && ownerToken) {
          if (lockLost || (leaseExpiresAt != null && Date.now() >= leaseExpiresAt)) {
            const renewed = await renewLease(db, ownerToken);
            if (!renewed) {
              lockLost = true;
              break;
            }
            leaseExpiresAt = Date.now() + LEASE_TTL_MS;
          }
        }

        if (lockLost) break;

        try {
          const result = await processOrder(db, order.ref, Timestamp.now(), dryRun, ownerToken);

          if (result.kind === 'written') {
            written += 1;
            console.log(`  ${dryRun ? 'would write' : 'wrote'} ${order.id} (${result.reason})`);
          } else if (result.kind === 'skipped') {
            skipped += 1;
            const reason = result.reason ?? 'unknown';
            skippedByReason[reason] = (skippedByReason[reason] ?? 0) + 1;
            skippedOrders.push({ orderId: order.id, reason, status: result.status });
            console.log(`  - ${order.id} (${reason})`);
          }
        } catch (err) {
          failed += 1;
          const errorMsg = err instanceof Error ? err.message : String(err);
          failedOrders.push({ orderId: order.id, error: errorMsg });
          console.error(`  ! ${order.id} FAILED: ${errorMsg}`);
        }
      }

      if (lockLost) break;
    } while (cursor != null && !(limit > 0 && written >= limit));

    report.totalScanned = totalScanned;
    report.totalWritten = written;
    report.totalSkipped = skipped;
    report.totalFailed = failed;
    report.skippedByReason = skippedByReason;
    report.skippedOrders = skippedOrders;
    report.failedOrders = failedOrders;
    report.pagesProcessed = pagesProcessed;
  } finally {
    if (!dryRun && ownerToken) {
      try {
        await releaseLock(db, ownerToken);
      } catch {
        // Lock release failure is non-fatal; the lease expires automatically.
      }
    }
  }

  report.completedAt = new Date().toISOString();
  report.lockAcquired = lockAcquired;

  if (lockAcquireError) {
    // Already logged above; no summary needed.
  } else if (!dryRun && !lockAcquired) {
    // Already logged above (contention).
  } else if (lockLost) {
    console.error(
      `Backfill aborted: lost migration lock ownership after ${report.totalScanned} scanned / ${report.totalWritten} written.`,
    );
  } else {
    console.log(
      `${dryRun ? 'dry run: ' : ''}${report.totalScanned} in-flight order(s) scanned across ${report.pagesProcessed} page(s), `
      + `${report.totalSkipped} skipped, ${report.totalWritten} ${dryRun ? 'would be written' : 'written'}, ${report.totalFailed} failed`,
    );
    if (report.totalWritten > 0 || report.totalFailed > 0) {
      console.log(
        `  Summary: ${report.totalWritten} ${dryRun ? 'would-be-written' : 'written'} order(s) now carry a frozen cost basis.`,
      );
      if (report.totalFailed > 0) {
        console.log(`  ${report.totalFailed} order(s) failed — review failedOrders in the report.`);
      }
    }
    if (!dryRun && report.totalWritten > 0) {
      console.log('  NOTE: completed/cancelled orders were never scanned — their posted cost is untouched.');
    }
  }

  return report;
}

async function main(): Promise<void> {
  const db = initialize();
  console.log(
    `Backfilling ${ORDERS}.bomSnapshot in project ${projectId()}`
    + `${DRY_RUN ? ' (dry run — no writes)' : ' (WRITE MODE)'}`
    + `${STATUS_FILTER ? ` status=${STATUS_FILTER}` : ''}`
    + `${LIMIT ? ` limit=${LIMIT}` : ''}`
    + `${MAX_SCANNED ? ` max-scanned=${MAX_SCANNED}` : ''}`,
  );
  console.log(`Scope: ${IN_FLIGHT_STATUSES.join(', ')}. Excluded: ${TERMINAL_STATUSES.join(', ')}.`);
  if (!DRY_RUN) {
    console.log('This writes to Firestore. Re-run without --write/--execute for a dry run first.');
  }
  const report = await backfill(db, { dryRun: DRY_RUN, limit: LIMIT, statusFilter: STATUS_FILTER ?? undefined, maxScanned: MAX_SCANNED });
  console.log(JSON.stringify(report, null, 2));
}

// Only self-execute when run directly, so the pure functions above can be
// imported by a unit test without touching a project.
if (process.argv[1]?.includes('backfill-production-order-bom-snapshots')) {
  main().catch((err: unknown) => {
    console.error('bomSnapshot backfill failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
