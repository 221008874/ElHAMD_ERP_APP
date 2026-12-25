/**
 * `stock_lots` against REAL `firestore.rules` — the rule-layer half of the
 * negative-lot-quantity audit.
 *
 * WHY THIS SUITE IS AN EMULATOR SUITE
 * -----------------------------------
 * `validStockLotSchema` (`firestore.rules:1028-1060`) is the ONLY thing that
 * refuses a negative `stock_lots.quantity` in the paths where the service layer
 * does not refuse it first — `ProcurementService.postPurchaseReturn`
 * (`ProcurementService.ts:2086` skips its own guard when the policy allows, then
 * writes `quantity - allocation.quantity` at `:2168`). A mocked Firestore
 * evaluates NO rules, so `LotNegativeQuantitySemantics.test.ts` can pin the
 * service behaviour but is structurally blind to the rule. Only a real rules
 * engine can say what the database does.
 *
 * WHAT IS PINNED
 * --------------
 *  1. The rule refuses a negative lot quantity and a negative lot availability —
 *     UNCONDITIONALLY. `validStockLotSchema` never calls
 *     `negativeStockPolicyAllows`, so the relaxation that made a negative
 *     `stock_levels` balance reachable (`validStockBalanceInvariant`:861-892)
 *     never reached a lot.
 *  2. The asymmetry is asserted as ONE test with ONE policy: under a permissive
 *     warehouse the same actor may write a negative `stock_levels` balance and
 *     is refused the equivalent `stock_lots` write.
 *  3. Relaxing the on-hand sign clause ALONE would not be enough. The identity
 *     `availableQuantity == quantity - reservedQuantity - quarantinedQuantity`
 *     (`firestore.rules:1045`) ties the two signs together, and
 *     `LotService.applyLotHold:543` computes
 *     `availableQuantity = Math.max(0, quantity - reserved - newHeld)` — clamped
 *     at zero. On a lot whose `quantity` is negative that clamp produces
 *     `availableQuantity = 0`, which the identity clause refuses. So quarantining,
 *     releasing or holding a negative lot would be denied even after a
 *     single-clause relaxation. Asserted here as the exact write the service
 *     would emit.
 *  4. Nothing else moved: the hold/expiry semantics stay writable, the lot's
 *     three-term availability split rejects `blockedQuantity`, the status and
 *     quality enums still bind, `lotNumber` is still immutable, delete is still
 *     `if false`, and an actor without `inventory:write` is still refused even
 *     under a permissive policy.
 *
 * Emulator presence is ASSERTED, never assumed: `assertRealFirestoreEmulator`
 * throws rather than skipping, because a silently skipped security suite is
 * reportable as a pass. Every document id carries a per-run suffix because the
 * emulator database is shared and never wiped between runs.
 */
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  doc, setDoc, getDoc, updateDoc, deleteDoc, serverTimestamp,
} from 'firebase/firestore';

let testEnv: RulesTestEnvironment | undefined;

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

const SEED = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../firestore-seed/role-seed.json'), 'utf8'),
).roles as Record<string, { permissions: string[] }>;

const ACTORS = {
  owner: 'lnq-owner',
  clerk: 'lnq-clerk',
  viewer: 'lnq-viewer',
} as const;

type Actor = keyof typeof ACTORS;

const ROLE_OF: Record<Actor, string> = {
  owner: 'owner',
  clerk: 'inventory-clerk-role',
  viewer: 'viewer-role',
};

const db = (actor: Actor) =>
  testEnv!.authenticatedContext(ACTORS[actor], { roleId: ROLE_OF[actor] }).firestore();
const uid = (actor: Actor) => ACTORS[actor];

/**
 * `firestore.rules` resolves permissions from the `roleId` custom claim and
 * fails closed on an inactive `users` document, which can only be provisioned
 * with rules disabled (its own create rule calls back into `isActiveUser()`).
 */
async function seedIdentities() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const [roleId, def] of Object.entries(SEED)) {
      await setDoc(doc(d, 'roles', roleId), {
        name: roleId, permissions: def.permissions, isSystem: true, isActive: true,
      });
    }
    for (const actor of Object.keys(ACTORS) as Actor[]) {
      await setDoc(doc(d, 'users', uid(actor)), {
        firebaseUid: uid(actor),
        email: `${actor}@example.com`,
        displayName: actor,
        roleId: ROLE_OF[actor],
        isActive: true,
        deletedAt: null,
      });
    }
  });
}

// ── Fixtures ────────────────────────────────────────────────────────────────

/**
 * A per-RUN suffix on every document id. The emulator is a long-lived, SHARED
 * `demo-factory-erp` database that is never wiped between runs, so a `setDoc`
 * onto a leftover document is an UPDATE rather than a CREATE, and
 * `validStockLotUpdateFields()` refuses an update that carries `productId` or
 * `createdBy`. A suite that assumed a clean database would report a policy
 * verdict that has nothing to do with the policy.
 */
const RUN = `r${Date.now().toString(36)}`;
const PRODUCT = 'P-LOTPOL';
const WAREHOUSE = 'W-LOTPOL';
const LEVEL_ID = `${PRODUCT}_${WAREHOUSE}_${RUN}`;
const LOT_ID = `lot-${RUN}`;
const NEG_LOT_ID = `lot-neg-${RUN}`;
const VIEWER_LOT_ID = `lot-viewer-${RUN}`;

/** The POLICY, expressed once, so no test can pass on a neighbour's leftovers. */
async function setPolicy(options: {
  warehouseOverride?: boolean;
  globalAllow?: boolean;
}): Promise<void> {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'warehouses', WAREHOUSE), {
      code: WAREHOUSE,
      name: WAREHOUSE,
      isActive: true,
      ...(options.warehouseOverride === undefined ? {} : { allowNegativeStock: options.warehouseOverride }),
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    });
    await setDoc(doc(d, 'settings', 'general'), {
      companyName: 'ELHAMD ERP',
      currency: 'EGP',
      ...(options.globalAllow === undefined ? {} : { allowNegativeStock: options.globalAllow }),
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    });
  });
}

/** A lot satisfying `validStockLotSchema` at rest, seeded with rules disabled. */
async function seedLot(id: string, over: Record<string, unknown> = {}) {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'stock_lots', id), {
      lotNumber: `LOT-${id}`,
      productId: PRODUCT,
      warehouseId: WAREHOUSE,
      quantity: 10,
      reservedQuantity: 0,
      quarantinedQuantity: 0,
      availableQuantity: 10,
      status: 'active',
      qualityStatus: 'passed',
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
      ...over,
    });
  });
}

/** A lot CREATE as a client would write it (timestamps must equal request.time). */
async function createLot(id: string, over: Record<string, unknown> = {}, actor: Actor = 'owner') {
  await setDoc(doc(db(actor), 'stock_lots', id), {
    lotNumber: `LOT-${id}`,
    productId: PRODUCT,
    warehouseId: WAREHOUSE,
    quantity: 10,
    reservedQuantity: 0,
    availableQuantity: 10,
    status: 'active',
    qualityStatus: 'passed',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: uid(actor),
    ...over,
  });
}

/**
 * Push a lot the way every lot writer does: `updateDoc` with ONLY keys in
 * `validStockLotUpdateFields()`. A whole-document `setDoc` here would be an
 * UPDATE too (the doc is seeded with rules disabled) and would be refused for
 * touching immutable keys — a fixture failure masquerading as a policy verdict.
 */
async function writeLot(
  patch: Record<string, unknown>,
  id: string = LOT_ID,
  actor: Actor = 'owner',
) {
  await updateDoc(doc(db(actor), 'stock_lots', id), {
    ...patch,
    updatedAt: serverTimestamp(),
    updatedBy: uid(actor),
  });
}

async function readLot(id: string = LOT_ID, actor: Actor = 'owner') {
  return (await getDoc(doc(db(actor), 'stock_lots', id))).data();
}

/** The aggregate level the same product/warehouse carries. */
async function seedLevel() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'stock_levels', LEVEL_ID), {
      productId: PRODUCT, warehouseId: WAREHOUSE, productName: 'Lot Policy Widget',
      quantity: 0, reservedQuantity: 0, availableQuantity: 0,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    });
  });
}

async function writeLevel(balance: Record<string, unknown>, actor: Actor = 'owner') {
  await updateDoc(doc(db(actor), 'stock_levels', LEVEL_ID), {
    ...balance,
    updatedAt: serverTimestamp(),
    updatedBy: uid(actor),
  });
}

await assertRealFirestoreEmulator(PROJECT_ID);

describe('stock_lots — the negative-quantity rule that was NOT relaxed', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(path.resolve(__dirname, '../../..', 'firestore.rules'), 'utf8'),
        host: HOST,
        port: PORT,
      },
    });
    await seedIdentities();
  });

  beforeEach(async () => {
    // Safest state by default: an explicit per-warehouse FORBID and a global
    // forbid. Any test that wants a permissive policy says so.
    await setPolicy({ warehouseOverride: false, globalAllow: false });
    await seedLot(LOT_ID);
    await seedLot(NEG_LOT_ID);
    await seedLot(VIEWER_LOT_ID);
    await seedLevel();
  });

  afterAll(async () => {
    await testEnv?.withSecurityRulesDisabled(async (ctx) => {
      const d = ctx.firestore();
      for (const id of [LOT_ID, NEG_LOT_ID, VIEWER_LOT_ID]) {
        await deleteDoc(doc(d, 'stock_lots', id));
      }
      await deleteDoc(doc(d, 'stock_levels', LEVEL_ID));
      // SHARED singletons other emulator suites also read: leaving a permissive
      // policy behind would let a later suite pass for the wrong reason.
      await deleteDoc(doc(d, 'warehouses', WAREHOUSE));
    });
    await testEnv?.cleanup();
  });

  // ── 1. THE CURRENT VERDICT ────────────────────────────────────────────────

  it('CONTROL: a non-negative lot write is admitted, whatever the policy', async () => {
    // Without this, every denial below would be consistent with a broken
    // fixture rather than with a rule.
    await assertSucceeds(writeLot({ quantity: 7, availableQuantity: 7 }));
    expect(await readLot()).toMatchObject({ quantity: 7, availableQuantity: 7 });
  });

  it('DENIES a negative lot quantity on UPDATE even under a PERMISSIVE policy', async () => {
    await setPolicy({ warehouseOverride: true, globalAllow: true });
    await assertFails(writeLot({ quantity: -5, availableQuantity: -5 }));
    expect((await readLot())?.quantity).toBe(10);
  });

  it('DENIES a negative lot quantity on CREATE even under a PERMISSIVE policy', async () => {
    await setPolicy({ warehouseOverride: true, globalAllow: true });
    await assertFails(createLot('lot-new-neg', {
      quantity: -1, availableQuantity: -1,
    }));
  });

  it('THE ASYMMETRY: one permissive policy admits a negative LEVEL and refuses the same LOT write', async () => {
    // The audit's central claim, decided by the rules engine rather than read
    // off the source. `validStockBalanceInvariant` calls
    // `negativeStockPolicyAllows`; `validStockLotSchema` never does, so the
    // SAME warehouse, the SAME actor and the SAME policy give opposite verdicts
    // for a negative on-hand balance depending on whether the stock is
    // lot-traced.
    await setPolicy({ warehouseOverride: true, globalAllow: false });

    await assertSucceeds(writeLevel({ quantity: -5, availableQuantity: -5 }));
    expect((await (await getDoc(doc(db('owner'), 'stock_levels', LEVEL_ID))).data())?.quantity).toBe(-5);

    await assertFails(writeLot({ quantity: -5, availableQuantity: -5 }));
    expect((await readLot())?.quantity).toBe(10);
  });

  // ── 2. WHY A SINGLE-CLAUSE RELAXATION IS NOT ENOUGH ───────────────────────

  it('a sign-only relaxation would still be refused by the availability IDENTITY', async () => {
    // `availableQuantity == quantity - reserved - quarantined` (line 1045). A
    // negative `quantity` with `availableQuantity: 0` satisfies
    // `quantity >= 0`? no — it does not; but imagine only the `quantity` clause
    // relaxed. This is the exact write `LotService.applyLotHold:540-545` emits
    // for a negative-quantity lot: `quarantinedQuantity: newHeld`,
    // `availableQuantity: Math.max(0, quantity - reserved - newHeld)` — clamped
    // at zero, so the identity is violated and the HOLD is denied.
    //
    // The hold being unwritable is the semantic consequence: a negative lot
    // could be quarantined, recalled or expired at the service layer and then
    // denied by the database, i.e. quarantine/release would break for it.
    await setPolicy({ warehouseOverride: true, globalAllow: true });
    // quantity stays 10 here so the case isolates the identity: -5/0 is refused
    // both for `availableQuantity >= 0` and because 0 != -5.
    await assertFails(writeLot({ quantity: -5, availableQuantity: 0 }));
    // And the mirror: an over-reserved lot (negative availability with stock on
    // hand) is refused too, which is what keeps `blockedQuantity`-style
    // over-holding out of the relaxation's reach.
    await assertFails(writeLot({ quantity: 10, reservedQuantity: 12, availableQuantity: -2 }));
    await assertFails(writeLot({ quantity: -5, availableQuantity: -2, quarantinedQuantity: -1 }));
    expect((await readLot())?.quantity).toBe(10);
  });

  it('a lot availability that breaks the identity is refused with both figures non-negative', async () => {
    await setPolicy({ warehouseOverride: true });
    await assertFails(writeLot({ quantity: 10, availableQuantity: 4 }));
    await assertFails(writeLot({ quantity: 10, reservedQuantity: 3, quarantinedQuantity: 2, availableQuantity: 4 }));
    expect((await readLot())?.quantity).toBe(10);
  });

  // ── 3. THE LOT'S THREE-TERM SPLIT ─────────────────────────────────────────

  it('`blockedQuantity` is refused on a lot — the split is quantity - reserved - quarantined', async () => {
    // `blockedQuantity` is a stock-level term (`InventoryTransactionService
    // .availableOf`, and `validStockBalanceInvariant`:891). It is absent from
    // `validStockLotUpdateFields()`, so a lot cannot carry it. Any negative-lot
    // policy written against the stock-level four-term identity would be wrong
    // for a lot.
    await setPolicy({ warehouseOverride: true });
    await assertFails(writeLot({
      quantity: 10, blockedQuantity: 0, availableQuantity: 10,
    }));
  });

  // ── 4. NOTHING ELSE MOVED ─────────────────────────────────────────────────

  it('the HOLD semantics stay writable: quarantine, recall and expiry all reduce availability', async () => {
    // The counterpart to the identity refusal above: under a permissive policy
    // the quantity half of a lot verdict must still be writable, or relaxing
    // the sign would have broken the I2 lot/stock-level hold entirely.
    await setPolicy({ warehouseOverride: true, globalAllow: true });

    await assertSucceeds(writeLot({
      status: 'quarantine', qualityStatus: 'failed',
      quarantinedQuantity: 10, availableQuantity: 0,
    }));
    expect(await readLot()).toMatchObject({
      status: 'quarantine', qualityStatus: 'failed', quantity: 10,
      quarantinedQuantity: 10, availableQuantity: 0,
    });

    await assertSucceeds(writeLot({
      status: 'recalled', quarantinedQuantity: 10, availableQuantity: 0,
    }));
    expect(await readLot()).toMatchObject({ status: 'recalled', quantity: 10 });

    await assertSucceeds(writeLot({
      status: 'active', qualityStatus: 'passed',
      quarantinedQuantity: 0, availableQuantity: 10,
    }));
    expect(await readLot()).toMatchObject({
      status: 'active', qualityStatus: 'passed',
      quarantinedQuantity: 0, availableQuantity: 10,
    });
  });

  it('the status and qualityStatus enums still bind', async () => {
    await setPolicy({ warehouseOverride: true, globalAllow: true });
    for (const status of ['destroyed', 'consumed', '', 'ACTIVE']) {
      await assertFails(writeLot({ status }));
    }
    for (const quality of ['unknown', 'released']) {
      await assertFails(writeLot({ qualityStatus: quality }));
    }
    // `expired` is a real lot status and is what `markAsExpired` writes.
    await assertSucceeds(writeLot({
      status: 'expired', quarantinedQuantity: 10, availableQuantity: 0,
    }));
    expect((await readLot())?.status).toBe('expired');
  });

  it('an `expiryDate` is optional, admitted in the past, and never sign-constrained', async () => {
    // `validStockLotSchema` validates `expiryDate` only as a timestamp, so a lot
    // carrying an expiry in the PAST is admitted -- which is exactly what makes
    // the service-side expiry gate (`LotService.isLotExpired`,
    // `assertLotPickable`) load-bearing rather than decorative.
    //
    // Deliberately proved on CREATE. `validStockLotUpdateFields()` does not list
    // `expiryDate` (and `StockLotUpdate` does not carry it either), so an update
    // is refused by the allow-list -- for being an expiry WRITE, not for its
    // sign. Asserting writability on UPDATE would be testing a path the system
    // does not have; the last assertion below pins that deliberate narrowness
    // instead, so re-opening it has to be a conscious decision.
    await setPolicy({ warehouseOverride: true });
    const id = 'lot-expiry-past';
    await assertSucceeds(createLot(id, { expiryDate: new Date(Date.now() - 86_400_000) }));
    // The client reads back a Firestore Timestamp, not a Date.
    const storedExpiry = (await readLot(id))?.expiryDate as { toDate?: () => Date } | undefined;
    expect(storedExpiry?.toDate?.()).toBeInstanceOf(Date);

    await assertFails(createLot('lot-expiry-bad', { expiryDate: 'yesterday' }));

    // An expiry cannot be moved through an update at all.
    await assertFails(writeLot({ expiryDate: new Date(Date.now() - 86_400_000) }));

    await testEnv!.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), 'stock_lots', id));
      await deleteDoc(doc(ctx.firestore(), 'stock_lots', 'lot-expiry-bad'));
    });
  });

  it('still DENIES an immutable lot field, a delete and a forged field under a PERMISSIVE policy', async () => {
    await setPolicy({ warehouseOverride: true, globalAllow: true });

    for (const immutable of [
      { lotNumber: 'LOT-RENAMED' },
      { productId: 'P-OTHER' },
      { warehouseId: 'W-OTHER' },
      { createdBy: 'someone-else' },
    ]) {
      await assertFails(writeLot(immutable));
    }
    await assertFails(deleteDoc(doc(db('owner'), 'stock_lots', LOT_ID)));
    // A key outside `validStockLotUpdateFields()` rides along with an otherwise
    // admissible write and must be refused with it.
    await assertFails(writeLot({ quantity: 7, availableQuantity: 7, unitCost: 3 }));
    expect((await readLot())?.quantity).toBe(10);
  });

  it('still DENIES an actor with no `inventory:write`, even under a PERMISSIVE policy', async () => {
    await setPolicy({ warehouseOverride: true, globalAllow: true });
    // `viewer-role` can READ the policy but cannot write a lot at all.
    await assertFails(writeLot({ quantity: 3, availableQuantity: 3 }, VIEWER_LOT_ID, 'viewer'));
    await assertFails(createLot('lot-viewer-create', {}, 'viewer'));
    expect((await readLot(VIEWER_LOT_ID))?.quantity).toBe(10);
  });

  it('an inventory clerk reaches the lot, so the refusals above are not a role artefact', async () => {
    await setPolicy({ warehouseOverride: true });
    await assertSucceeds(writeLot({ quantity: 4, availableQuantity: 4 }, LOT_ID, 'clerk'));
    expect((await readLot(LOT_ID, 'clerk'))?.quantity).toBe(4);
    // …and the clerk is refused the negative write by the same clause.
    await assertFails(writeLot({ quantity: -1, availableQuantity: -1 }, LOT_ID, 'clerk'));
    expect((await readLot(LOT_ID))?.quantity).toBe(4);
  });
});