/**
 * PRODUCTION LOT SCHEMA — the `production_lots` documents the app must be able
 * to write, asserted against a real Firestore emulator with `firestore.rules`
 * enforcing.
 *
 * Why this file exists
 *
 * A تشغيلة (production lot) is written by THREE different flows, each with its
 * own shape the rule must accept:
 *
 *   1. createLot            — the planned shell (empty aggregates).
 *   2. createProductionOrder — the in-transaction member attach (aggregates
 *                             advance while status stays 'planned').
 *   3. start/complete/cancel — lifecycle transitions with their stamped fields.
 *
 * None of these is visible to the unit suite (mocked Firestore evaluates no
 * rules), and the production_orders side of the feature rides the existing
 * create branch, which only checks validBomSnapshot(). This suite pins the
 * lot-collection contract from both directions:
 *
 *   1. the EXACT payload shapes the service produces are accepted;
 *   2. forged or malformed payloads are rejected — including the smuggling
 *      cases the single-branch lifecycle update otherwise permits.
 */
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  doc, setDoc, getDoc, deleteDoc, updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

const OWNER = 'lot-owner';
const LOT_ID = 'lot-1';

const TS = new Date('2026-10-06T09:00:00Z');

/**
 * Field-for-field the shell `ProductionLotService.createLot` writes (after
 * ctx.set stamps createdAt/updatedAt/createdBy — resolved timestamps because
 * this test client is a different SDK instance from the service's).
 */
function createLotPayload(over: Record<string, unknown> = {}) {
  return {
    lotNumber: 'PLOT-000042',
    name: 'تشغيلة شوكولاتة 300 كجم',
    status: 'planned',
    plannedQuantities: [],
    totalOrderQuantity: 0,
    orderCount: 0,
    productionOrderIds: [],
    createdAt: TS,
    updatedAt: TS,
    createdBy: OWNER,
    ...over,
  };
}

/** The member-attach update: aggregates advance, status stays planned. */
function attachUpdate(over: Record<string, unknown> = {}) {
  return {
    plannedQuantities: [
      { productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 400 },
      { productId: 'hazelnut', productName: 'بندق', unit: 'kg', quantity: 220 },
    ],
    productionOrderIds: ['po-1'],
    orderCount: 1,
    totalOrderQuantity: 200,
    updatedAt: TS,
    updatedBy: OWNER,
    ...over,
  };
}

/** The start transition: operator weights recorded, load opened. */
function startUpdate(over: Record<string, unknown> = {}) {
  return {
    status: 'in_progress',
    issuedQuantities: [
      { productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 305 },
    ],
    startedBy: OWNER,
    startedAt: TS,
    updatedAt: TS,
    updatedBy: OWNER,
    ...over,
  };
}

const db = () =>
  testEnv!.authenticatedContext(OWNER, { roleId: 'owner' }).firestore();

const seedLot = async (over: Record<string, unknown> = {}) => {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'production_lots', LOT_ID), createLotPayload(over));
  });
};

const cleanLot = async () => {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await deleteDoc(doc(ctx.firestore(), 'production_lots', LOT_ID));
  });
};

await assertRealFirestoreEmulator(PROJECT_ID);

beforeAll(async () => {
  const rulesPath = path.resolve(__dirname, '../../..', 'firestore.rules');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: HOST, port: PORT },
  });
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', OWNER), {
      firebaseUid: OWNER,
      email: 'owner@test.com',
      displayName: 'Owner',
      roleId: 'owner',
      isActive: true,
      deletedAt: null,
    });
  });
});

afterEach(cleanLot);

describe('PRODUCTION LOT — create shape', () => {
  it('the owner can create the exact shell createLot builds', async () => {
    await assertSucceeds(setDoc(doc(db(), 'production_lots', LOT_ID), createLotPayload()));
    const stored = await getDoc(doc(db(), 'production_lots', LOT_ID));
    expect(stored.exists()).toBe(true);
    expect(stored.data()?.status).toBe('planned');
    expect(stored.data()?.orderCount).toBe(0);
  });

  it('a shell with pre-attached members is refused (members attach through orders)', async () => {
    await assertFails(setDoc(doc(db(), 'production_lots', LOT_ID), createLotPayload({
      orderCount: 1,
      productionOrderIds: ['po-1'],
    })));
  });

  it('issued-list STRUCTURE is enforced (size cap), but line content is the service\'s job', async () => {
    // Same division of labor as validBomSnapshot: rules cannot iterate a list
    // (no all()/every() builtin — evaluation errors deny everything), so the
    // rules check only the list's existence and size, while the per-line
    // contract (finite non-negative quantity) lives in
    // ProductionLotService.normalizeIssuedLine and is pinned by the unit suite.
    // A >200-line list IS refused here.
    const tooMany = Array.from({ length: 201 }, (_, i) => ({
      productId: `p-${i}`, productName: `صنف ${i}`, unit: 'kg', quantity: 1,
    }));
    await assertFails(setDoc(doc(db(), 'production_lots', LOT_ID), createLotPayload({
      issuedQuantities: tooMany,
    })));
    // And a legitimate list passes.
    await assertSucceeds(setDoc(doc(db(), 'production_lots', LOT_ID), createLotPayload({
      issuedQuantities: [
        { productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 305 },
      ],
    })));
  });

  it('a missing lotNumber or name is refused', async () => {
    const { lotNumber: _n, ...noNumber } = createLotPayload();
    await assertFails(setDoc(doc(db(), 'production_lots', LOT_ID), noNumber));
    const { name: _m, ...noName } = createLotPayload();
    await assertFails(setDoc(doc(db(), 'production_lots', LOT_ID), noName));
  });
});

describe('PRODUCTION LOT — member attach + lifecycle updates', () => {
  it('the member-attach update (aggregates only) is accepted', async () => {
    await seedLot();
    await assertSucceeds(updateDoc(doc(db(), 'production_lots', LOT_ID), attachUpdate()));
    const stored = await getDoc(doc(db(), 'production_lots', LOT_ID));
    expect(stored.data()?.orderCount).toBe(1);
  });

  it('accepts a weighed lot shell and a within-capacity member attach', async () => {
    await seedLot({ weightKg: 1000, allocatedWeightKg: 0 });
    await assertSucceeds(updateDoc(doc(db(), 'production_lots', LOT_ID), attachUpdate({ allocatedWeightKg: 620 })));
    const stored = await getDoc(doc(db(), 'production_lots', LOT_ID));
    expect(stored.data()?.allocatedWeightKg).toBe(620);
  });

  it('refuses a member attach whose allocated weight exceeds the lot weight', async () => {
    await seedLot({ weightKg: 300, allocatedWeightKg: 0 });
    await assertFails(updateDoc(doc(db(), 'production_lots', LOT_ID), attachUpdate({ allocatedWeightKg: 620 })));
  });

  it('refuses a create that allocates weight against a lot with no weight', async () => {
    await assertFails(setDoc(doc(db(), 'production_lots', LOT_ID), createLotPayload({
      weightKg: 300,
      allocatedWeightKg: 620,
    })));
  });

  it('the attach update cannot smuggle a lotNumber rewrite', async () => {
    await seedLot();
    await assertFails(updateDoc(doc(db(), 'production_lots', LOT_ID), attachUpdate({
      lotNumber: 'PLOT-999999',
    })));
  });

  it('the start transition is accepted, and a terminal lot cannot move', async () => {
    await seedLot();
    await assertSucceeds(updateDoc(doc(db(), 'production_lots', LOT_ID), startUpdate()));
    await cleanLot();
    await seedLot({ status: 'completed' });
    await assertFails(updateDoc(doc(db(), 'production_lots', LOT_ID), startUpdate()));
  });

  it('a member-attach update that drops the status key stays accepted (planned stays)', async () => {
    await seedLot();
    await assertSucceeds(updateDoc(doc(db(), 'production_lots', LOT_ID), attachUpdate()));
  });
});
