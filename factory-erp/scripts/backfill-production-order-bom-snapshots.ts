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
//
// Modelled on scripts/backfill-role-isactive.ts: same credential resolution order,
// same --dry-run convention, same "would write"/"unchanged" logging.
//
// This script has NOT been executed against production. Run it yourself:
//   node --experimental-strip-types scripts/backfill-production-order-bom-snapshots.ts --dry-run
//   node --experimental-strip-types scripts/backfill-production-order-bom-snapshots.ts --limit 50
//   node --experimental-strip-types scripts/backfill-production-order-bom-snapshots.ts   # all
import { readFileSync } from 'node:fs';
import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type Firestore, FieldValue, Timestamp } from 'firebase-admin/firestore';

const ORDERS = 'production_orders';
const BOMS = 'boms';
const DEFAULT_PROJECT = 'elhamd-erp-b755a';

/** Exactly the statuses `firestore.rules` will accept a backfill on. */
const IN_FLIGHT_STATUSES = ['pending', 'approved', 'processing', 'partially_completed'] as const;
type InFlightStatus = (typeof IN_FLIGHT_STATUSES)[number];

/** Statuses that are terminal for costing. Never touched, asserted at runtime. */
const TERMINAL_STATUSES = ['completed', 'cancelled'] as const;

interface BomItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unit: string;
  unitCost: number;
  wastePercentage?: number;
}

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag);
  if (index === -1) return null;
  return process.argv[index + 1] ?? null;
}

const DRY_RUN = process.argv.includes('--dry-run');
const LIMIT = Number(argValue('--limit') ?? '0') || 0;
const STATUS_FILTER = argValue('--status');

function projectId(): string {
  return argValue('--project') ?? process.env.FIREBASE_PROJECT_ID ?? DEFAULT_PROJECT;
}

function initialize(): void {
  if (getApps().length) return;

  const inline = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (inline) {
    const parsed = JSON.parse(inline) as ServiceAccount;
    initializeApp({ credential: cert(parsed), projectId: argValue('--project') ?? parsed.project_id });
    return;
  }

  const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (keyFile) {
    const parsed = JSON.parse(readFileSync(keyFile, 'utf-8')) as ServiceAccount;
    initializeApp({ credential: cert(parsed), projectId: argValue('--project') ?? parsed.project_id });
    return;
  }

  initializeApp({ projectId: projectId() });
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

type Decision =
  | { kind: 'write'; snapshot: Record<string, unknown> }
  | { kind: 'skip'; reason: string };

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
    return { kind: 'skip', reason: `status ${status} is terminal — posted/settled cost left untouched` };
  }
  if (!IN_FLIGHT_STATUSES.includes(status as InFlightStatus)) {
    return { kind: 'skip', reason: `status "${status}" is not an in-flight status` };
  }

  // Idempotence. An existing snapshot is never overwritten — a rerun is a no-op,
  // and a genuinely different basis is a decision for a human, not a script.
  if (data.bomSnapshot !== undefined && data.bomSnapshot !== null) {
    return { kind: 'skip', reason: 'already has a bomSnapshot — never overwritten' };
  }

  // An order with no `bomId` is malformed. The caller never resolves a BOM for it
  // in practice, so this is defence against a hand-edited document: writing a
  // basis that claims to belong to an unnamed BOM would be worse than skipping.
  if (typeof data.bomId !== 'string' || data.bomId === '') {
    return { kind: 'skip', reason: 'order has no bomId — nothing to snapshot' };
  }

  if (!bom) {
    return { kind: 'skip', reason: `BOM ${bomId} not found — cannot establish a basis` };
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
    };
  }
}

async function backfill(db: Firestore): Promise<void> {
  let query = db.collection(ORDERS).where('status', 'in', [...IN_FLIGHT_STATUSES]);
  if (STATUS_FILTER) query = query.where('status', '==', STATUS_FILTER);
  const snapshot = await query.get();

  let written = 0;
  let skipped = 0;
  const now = Timestamp.now();

  for (const orderDoc of snapshot.docs) {
    if (LIMIT > 0 && written >= LIMIT) {
      console.log(`  ... limit of ${LIMIT} reached, stopping (rerun to continue)`);
      break;
    }

    const data = (orderDoc.data() ?? {}) as Record<string, unknown>;
    const bomId = typeof data.bomId === 'string' ? data.bomId : '';
    const bomDoc = bomId ? await db.collection(BOMS).doc(bomId).get() : null;
    const decision = decideForOrder(
      data,
      bomDoc?.exists ? (bomDoc.data() as Record<string, unknown>) : null,
      bomId,
      now,
    );

    if (decision.kind === 'skip') {
      skipped += 1;
      console.log(`  - ${orderDoc.id} (${decision.reason})`);
      continue;
    }

    const summary = `${decision.snapshot.bomName} v${decision.snapshot.bomVersion} @ ${decision.snapshot.totalCost}`;
    console.log(`  ${DRY_RUN ? 'would write' : 'wrote'} ${orderDoc.id} (${summary})`);
    if (DRY_RUN) continue;

    // Merge, and write ONLY bomSnapshot + updatedAt. Every other field on a
    // production order is load-bearing, so a whole-document `set` could silently
    // drop something this script never meant to touch. This mirrors the
    // `hasOnly(['bomSnapshot','updatedAt'])` constraint in `firestore.rules`.
    await orderDoc.ref.set(
      { bomSnapshot: decision.snapshot, updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    written += 1;
  }

  console.log(
    `${DRY_RUN ? 'dry run: ' : ''}${snapshot.size} in-flight order(s) scanned, `
    + `${skipped} skipped, ${written} ${DRY_RUN ? 'would be written' : 'written'}`,
  );
  if (!DRY_RUN && written > 0) {
    console.log(`  ${written} order(s) now carry a frozen cost basis.`);
    console.log('  NOTE: completed/cancelled orders were never scanned — their posted cost is untouched.');
  }
}

async function main(): Promise<void> {
  initialize();
  console.log(
    `Backfilling ${ORDERS}.bomSnapshot in project ${projectId()}`
    + `${DRY_RUN ? ' (dry run)' : ''}${STATUS_FILTER ? ` status=${STATUS_FILTER}` : ''}${LIMIT ? ` limit=${LIMIT}` : ''}`,
  );
  console.log(`Scope: ${IN_FLIGHT_STATUSES.join(', ')}. Excluded: ${TERMINAL_STATUSES.join(', ')}.`);
  if (!DRY_RUN) {
    console.log('This writes to Firestore. Re-run with --dry-run first if unsure.');
  }
  await backfill(getFirestore());
}

// Only self-execute when run directly, so the pure `decideForOrder` above can be
// imported by a unit test without touching a project.
if (process.argv[1]?.includes('backfill-production-order-bom-snapshots')) {
  main().catch((err: unknown) => {
    console.error('bomSnapshot backfill failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
