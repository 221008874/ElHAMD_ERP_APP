/**
 * `stock_lots` sign semantics against REAL `firestore.rules` — the audit that
 * decides whether the negative-stock policy may be relaxed to cover lot-traced
 * stock.
 *
 * WHAT IS DIFFERENT ABOUT THIS FILE
 * ---------------------------------
 * `LotNegativeQuantity.rules.test.ts` (existing prior art) proves the CURRENT
 * verdict: a negative lot is refused, and a permissive policy admits a negative
 * LEVEL while refusing the same LOT write. This file pins the three things that
 * verdict does NOT settle, and that a sign relaxation would otherwise be assumed
 * to be free:
 *
 *   1. EXPIRY IS NOT A RULE CONCERN AT ALL — and not even a mutable one.
 *      `validStockLotSchema` validates `expiryDate` only as a timestamp and
 *      `validStockLotUpdateFields()` does not list it, so a lot carrying an
 *      expiry in the past is ADMITTED and the date can never be corrected
 *      afterwards. The only mutable expression of expiry is `status:
 *      'expired'`, and the only thing that ever refuses to pick such a lot is
 *      `LotService.assertLotPickable` (service layer). So a relaxation of the
 *      SIGN clause cannot change what "expired" means — but it also cannot be
 *      used to fix a mis-dated lot, which is the part a policy author has to
 *      know about.
 *   2. THE LOT'S AVAILABILITY IS A THREE-TERM IDENTITY, the stock level's is
 *      FOUR-TERM. `availableQuantity == quantity - reservedQuantity -
 *      quarantinedQuantity` (line 1045) versus `… - blockedQuantity` (line 891),
 *      and `blockedQuantity` is not even in the lot update allow-list. A negative
 *      -lot policy written by copying the relaxed stock-level clause would be
 *      wrong by one term.
 *   3. THE RELAXED LEVEL CLAUSE IS FOUR-TERM AWARE. Under a permissive policy a
 *      negative on-hand with a non-zero BLOCKED hold is admitted with the
 *      identity recomputed — so the thing that was already deployed for
 *      `stock_levels` has a shape the lot model cannot borrow.
 *
 * Emulator presence is ASSERTED, never skipped (`assertRealFirestoreEmulator`
 * throws): a silently skipped security suite is reportable as a pass. Every
 * document id carries a per-run suffix and `afterAll` cleans up, because the
 * emulator database is shared and never wiped — an un-isolated suite reports a
 * verdict that has nothing to do with the policy.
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
  owner: 'lsg-owner',
  clerk: 'lsg-clerk',
} as const;

type Actor = keyof typeof ACTORS;

const ROLE_OF: Record<Actor, string> = {
  owner: 'owner',
  clerk: 'inventory-clerk-role',
};

const db = (actor: Actor) =>
  testEnv!.authenticatedContext(ACTORS[actor], { roleId: ROLE_OF[actor] }).firestore();
const uid = (actor: Actor) => ACTORS[actor];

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

const RUN = `s${Date.now().toString(36)}`;
const PRODUCT = 'P-LOGSIGN';
const WAREHOUSE = 'W-LOGSIGN';
const LEVEL_ID = `${PRODUCT}_${WAREHOUSE}_${RUN}`;
const LOT_ID = `lot-${RUN}`;
const LOT2_ID = `lot2-${RUN}`;
const LOT3_ID = `lot3-${RUN}`;
const LEVEL2_ID = `${PRODUCT}_${WAREHOUSE}b_${RUN}`;

const day = 86_400_000;

/**
 * The negative-stock policy, expressed once per test so no case can pass on a
 * neighbour's leftovers. `warehouse`/`global` omitted entirely = the field is
 * absent, which is the "inherit" shape the resolver distinguishes from `false`.
 */
async function setPolicy(p: { warehouse?: boolean; global?: boolean }): Promise<void> {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'warehouses', WAREHOUSE), {
      code: WAREHOUSE, name: WAREHOUSE, isActive: true,
      ...(p.warehouse === undefined ? {} : { allowNegativeStock: p.warehouse }),
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    });
    await setDoc(doc(d, 'settings', 'general'), {
      companyName: 'ELHAMD ERP', currency: 'EGP',
      ...(p.global === undefined ? {} : { allowNegativeStock: p.global }),
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    });
  });
}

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

async function seedLevel(id: string, over: Record<string, unknown> = {}) {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'stock_levels', id), {
      productId: PRODUCT, warehouseId: WAREHOUSE, productName: 'Lot Sign Widget',
      quantity: 10, reservedQuantity: 0, availableQuantity: 10,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
      ...over,
    });
  });
}

/** A CREATE exactly as `LotService.createLot` / `InventoryService.receiveLot` write one. */
async function createLot(
  id: string,
  over: Record<string, unknown> = {},
  actor: Actor = 'owner',
) {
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
 * Push a lot the way every lot writer does: `updateDoc` carrying ONLY keys in
 * `validStockLotUpdateFields()`. A whole-document `setDoc` would be an UPDATE
 * (the doc is seeded with rules disabled) and would be refused for touching
 * immutable keys — a fixture failure masquerading as a policy verdict.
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

async function writeLevel(
  id: string,
  balance: Record<string, unknown>,
  actor: Actor = 'owner',
) {
  await updateDoc(doc(db(actor), 'stock_levels', id), {
    ...balance,
    updatedAt: serverTimestamp(),
    updatedBy: uid(actor),
  });
}

await assertRealFirestoreEmulator(PROJECT_ID);

describe('stock_lots — what a sign relaxation would have to preserve', () => {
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
    // Fail-closed by default; a permissive case says so explicitly.
    await setPolicy({ warehouse: false, global: false });
    await seedLot(LOT_ID);
    await seedLot(LOT2_ID);
    await seedLot(LOT3_ID);
    await seedLevel(LEVEL_ID);
    await seedLevel(LEVEL2_ID);
  });

  afterAll(async () => {
    await testEnv?.withSecurityRulesDisabled(async (ctx) => {
      const d = ctx.firestore();
      for (const id of [LOT_ID, LOT2_ID, LOT3_ID]) {
        await deleteDoc(doc(d, 'stock_lots', id));
      }
      await deleteDoc(doc(d, 'stock_levels', LEVEL_ID));
      await deleteDoc(doc(d, 'stock_levels', LEVEL2_ID));
      // A permissive policy left behind would let a LATER suite pass for the
      // wrong reason; `settings/general` is a shared singleton.
      await deleteDoc(doc(d, 'warehouses', WAREHOUSE));
    });
    await testEnv?.cleanup();
  });

  // ── CONTROL ───────────────────────────────────────────────────────────────

  it('CONTROL: an admissible lot write lands, so the denials below are the rules', async () => {
    await assertSucceeds(writeLot({ quantity: 6, availableQuantity: 6 }));
    expect(await readLot()).toMatchObject({ quantity: 6, availableQuantity: 6 });
  });

  // ── 1. THE SIGN CLAUSE IS UNCONDITIONAL ───────────────────────────────────

  it('refuses a negative lot on UPDATE with BOTH policy switches permissive', async () => {
    // Nothing in `validStockLotSchema` calls `negativeStockPolicyAllows`, so
    // neither the warehouse override nor `settings/general` is consulted.
    await setPolicy({ warehouse: true, global: true });
    await assertFails(writeLot({ quantity: -1, availableQuantity: -1 }));
    expect((await readLot())?.quantity).toBe(10);
  });

  it('refuses a negative lot on CREATE with BOTH policy switches permissive', async () => {
    await setPolicy({ warehouse: true, global: true });
    await assertFails(createLot(`lot-sign-neg-${RUN}`, { quantity: -1, availableQuantity: -1 }));
    expect((await getDoc(doc(db('owner'), 'stock_lots', `lot-sign-neg-${RUN}`))).exists()).toBe(false);
  });

  it('refuses a negative lot availability while the on-hand stays positive', async () => {
    // The over-reservation direction: `quantity >= 0` holds, so a relaxation
    // scoped to `data.quantity < 0` would not reach it. That is what keeps a
    // hold from manufacturing a negative balance.
    await setPolicy({ warehouse: true, global: true });
    await assertFails(writeLot({ quantity: 10, reservedQuantity: 12, availableQuantity: -2 }));
    expect((await readLot())?.quantity).toBe(10);
  });

  // ── 2. EXPIRY IS NOT A RULE CONCERN, AND NOT A MUTABLE ONE ────────────────

  it('ADMITS a lot whose expiry is already in the past', async () => {
    // Load-bearing for the audit: the database has no opinion about expiry at
    // all, so every expiry guarantee in the system is the service-layer
    // `LotService.assertLotPickable` gate and nothing else. Relaxing the SIGN
    // clause therefore cannot change what "expired" means — and equally cannot
    // be leveraged to introduce an expiry policy.
    await assertSucceeds(createLot(`lot-exp-${RUN}`, {
      expiryDate: new Date(Date.now() - day),
      quantity: 4,
      availableQuantity: 4,
    }));
    const lot = await (await getDoc(doc(db('owner'), 'stock_lots', `lot-exp-${RUN}`))).data();
    // The emulator returns a `Timestamp`; only the fact that it is a timestamp
    // matters to the rule, so that is what is asserted.
    expect(lot?.expiryDate).toBeTruthy();
    const millis = (lot?.expiryDate as { toMillis?: () => number }).toMillis?.()
      ?? (lot?.expiryDate as unknown as Date).getTime();
    expect(millis).toBeLessThan(Date.now());
  });

  it('REFUSES to move `expiryDate` after creation', async () => {
    // `expiryDate` is absent from `validStockLotUpdateFields()`, so a mis-dated
    // lot cannot be corrected — it can only be parked as `status: 'expired'`.
    // A relaxation of the sign clause inherits this restriction unchanged.
    await assertFails(writeLot({ expiryDate: new Date(Date.now() + 365 * day) }));
    expect(await readLot()).not.toHaveProperty('expiryDate');
    await assertFails(writeLot({ expiryDate: 'tomorrow' }));
  });

  it('the only mutable expression of expiry is the `expired` status', async () => {
    await assertSucceeds(writeLot({
      status: 'expired', quarantinedQuantity: 10, availableQuantity: 0,
    }));
    expect(await readLot()).toMatchObject({
      status: 'expired', quantity: 10, quarantinedQuantity: 10, availableQuantity: 0,
    });
  });

  // ── 3. THREE-TERM LOT IDENTITY vs FOUR-TERM LEVEL IDENTITY ────────────────

  it('the lot identity is `quantity - reserved - quarantined`, with no blocked term', async () => {
    await setPolicy({ warehouse: true });
    // 10 - 3 - 2 = 5.
    await assertSucceeds(writeLot({
      quantity: 10, reservedQuantity: 3, quarantinedQuantity: 2, availableQuantity: 5,
    }));
    expect(await readLot()).toMatchObject({ availableQuantity: 5 });
    // Any other figure breaks the identity.
    await assertFails(writeLot({ quantity: 10, reservedQuantity: 3, quarantinedQuantity: 2, availableQuantity: 4 }));
    // `blockedQuantity` is a stock-level term; a lot cannot carry it at all.
    await assertFails(writeLot({ quantity: 10, reservedQuantity: 0, quarantinedQuantity: 0, availableQuantity: 10, blockedQuantity: 0 }));
    await assertFails(writeLot({ quantity: 10, blockedQuantity: 2, availableQuantity: 8 }));
  });

  it('a negative quarantined quantity is refused on a lot regardless of the sign of the balance', async () => {
    // Holds may not be used to manufacture a negative on-hand, exactly as on a
    // stock level. Unconditional in both schemas.
    await setPolicy({ warehouse: true, global: true });
    await assertFails(writeLot({
      quantity: 10, reservedQuantity: 0, quarantinedQuantity: -1, availableQuantity: 11,
    }));
    expect((await readLot())?.quantity).toBe(10);
  });

  it('the RELAXED level clause is four-term aware — a negative level with a blocked hold is admitted', async () => {
    // The stock-level relaxation that is staged for deployment already admits
    // this. The lot model has no `blockedQuantity` term to relax, so the two
    // policies cannot share one clause: whatever is written for lots has to be
    // expressed in the lot's own three terms.
    await setPolicy({ warehouse: true });
    await assertSucceeds(writeLevel(LEVEL2_ID, {
      quantity: -5, reservedQuantity: 0, quarantinedQuantity: 0,
      blockedQuantity: 2, availableQuantity: -7,
    }));
    expect((await (await getDoc(doc(db('owner'), 'stock_levels', LEVEL2_ID))).data())).toMatchObject({
      quantity: -5, blockedQuantity: 2, availableQuantity: -7,
    });
    // …but the holds themselves stay non-negative on the level too.
    await assertFails(writeLevel(LEVEL2_ID, {
      quantity: -5, reservedQuantity: 0, quarantinedQuantity: 0,
      blockedQuantity: -1, availableQuantity: -6,
    }));
  });

  // ── 4. THE HOLD SEMANTICS A RELAXATION MUST NOT BREAK ────────────────────

  it('quarantine, recall and release stay writable under a permissive policy', async () => {
    // `LotService.applyLotHold` writes `quantity - reserved - held` for BOTH
    // directions, so this is the exact shape of every hold write. If a sign
    // relaxation ever produced a lot whose on-hand is negative, THIS write is
    // the one that has to keep working — and with `quantity >= 0` gone it would
    // be admitted only if the availability clause is relaxed with it.
    await setPolicy({ warehouse: true, global: true });

    await assertSucceeds(writeLot({
      status: 'quarantine', qualityStatus: 'failed',
      quarantinedQuantity: 10, availableQuantity: 0,
    }, LOT_ID));
    expect(await readLot(LOT_ID)).toMatchObject({
      status: 'quarantine', qualityStatus: 'failed',
      quantity: 10, quarantinedQuantity: 10, availableQuantity: 0,
    });

    await assertSucceeds(writeLot({
      status: 'recalled', qualityStatus: 'conditional',
      quarantinedQuantity: 10, availableQuantity: 0,
    }, LOT_ID));
    expect(await readLot(LOT_ID)).toMatchObject({ status: 'recalled', quarantinedQuantity: 10 });

    await assertSucceeds(writeLot({
      status: 'active', qualityStatus: 'passed',
      quarantinedQuantity: 0, availableQuantity: 10,
    }, LOT_ID));
    expect(await readLot(LOT_ID)).toMatchObject({
      status: 'active', qualityStatus: 'passed',
      quantity: 10, quarantinedQuantity: 0, availableQuantity: 10,
    });

    // A partial hold — the ordinary QA case — round-trips on the identity.
    await assertSucceeds(writeLot({
      reservedQuantity: 3, quarantinedQuantity: 2, availableQuantity: 5,
    }, LOT2_ID));
    expect(await readLot(LOT2_ID)).toMatchObject({ availableQuantity: 5 });
  });

  it('a reserve/release round-trip stays inside the identity', async () => {
    await setPolicy({ warehouse: true });
    await assertSucceeds(writeLot({ reservedQuantity: 4, availableQuantity: 6 }, LOT3_ID));
    expect(await readLot(LOT3_ID)).toMatchObject({ reservedQuantity: 4, availableQuantity: 6 });
    await assertSucceeds(writeLot({ reservedQuantity: 0, availableQuantity: 10 }, LOT3_ID));
    expect(await readLot(LOT3_ID)).toMatchObject({ reservedQuantity: 0, availableQuantity: 10 });
  });

  // ── 5. NOTHING ELSE IN THE LOT GATE MOVES ─────────────────────────────────

  it('still refuses an immutable field, a delete and a forged field under a permissive policy', async () => {
    await setPolicy({ warehouse: true, global: true });
    for (const immutable of [
      { lotNumber: 'LOT-RENAMED' },
      { productId: 'P-OTHER' },
      { warehouseId: 'W-OTHER' },
      { createdBy: 'someone-else' },
    ]) {
      await assertFails(writeLot(immutable));
    }
    await assertFails(deleteDoc(doc(db('owner'), 'stock_lots', LOT_ID)));
    await assertFails(writeLot({ quantity: 7, availableQuantity: 7, unitCost: 3 }));
    expect((await readLot())?.quantity).toBe(10);
  });

  it('still refuses a forbidden status and a forbidden quality status', async () => {
    await setPolicy({ warehouse: true, global: true });
    for (const status of ['consumed', 'destroyed', 'ACTIVE', '']) {
      await assertFails(writeLot({ status }));
    }
    for (const quality of ['released', 'unknown']) {
      await assertFails(writeLot({ qualityStatus: quality }));
    }
    expect((await readLot())?.status).toBe('active');
  });

  it('an inventory clerk reaches the lot, so the refusals are not a role artefact', async () => {
    await setPolicy({ warehouse: true });
    await assertSucceeds(writeLot({ quantity: 4, availableQuantity: 4 }, LOT_ID, 'clerk'));
    expect((await readLot(LOT_ID, 'clerk'))?.quantity).toBe(4);
    await assertFails(writeLot({ quantity: -1, availableQuantity: -1 }, LOT_ID, 'clerk'));
    expect((await readLot(LOT_ID))?.quantity).toBe(4);
  });
});
