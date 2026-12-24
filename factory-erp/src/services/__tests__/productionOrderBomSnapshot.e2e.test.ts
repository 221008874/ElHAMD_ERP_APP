/**
 * PRODUCTION ORDER BOM SNAPSHOT — `bomSnapshot` lifecycle against a real
 * Firestore emulator, asserting PERSISTED STATE.
 *
 * Why this cannot be a unit test: the whole point of the snapshot is which writes
 * `firestore.rules` permits. That rule lives outside the services, so a mocked
 * store can only ever assert "we called update with something", never "the field
 * is genuinely immutable" or "this write was refused". The security claims here
 * are decided by the rules engine, so they are asserted against the real one.
 *
 * The invariant under test: a production order's COST BASIS is a property of the
 * order. Before the snapshot existed, `bomId` was the only pointer, and because
 * the BOM document is mutable in place (`BomRevisionService.approveRevision`
 * overwrites `items`/`totalCost`) plus the previous costing policy re-read
 * `Product.costPrice` on every completion, an order could be silently re-priced
 * by a change it never saw. The snapshot closes that, and the rules are what
 * keep it closed.
 *
 * Both directions matter and both are asserted:
 *   - the legitimate paths (create with a snapshot; the one-time backfill onto an
 *     order that has none) must SUCCEED, or the app is simply broken;
 *   - every path that would rewrite an existing basis must FAIL, or the fix is
 *     cosmetic.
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
  doc, setDoc, getDoc, deleteDoc, updateDoc, serverTimestamp, Timestamp,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

const ACTORS = {
  writer: 'bs-writer',
  reader: 'bs-reader',
} as const;

const ROLES = {
  writer: { permissions: ['production:read', 'production:write'] },
  reader: { permissions: ['production:read'] },
} as const;

const db = (actor: keyof typeof ACTORS) =>
  testEnv!.authenticatedContext(ACTORS[actor], { roleId: `bs-role-${actor}` }).firestore();

const ORDER_ID = 'bs-order-1';

/** A snapshot exactly as `ProductionService.createProductionOrder` writes it. */
function bomSnapshot(over: Record<string, unknown> = {}) {
  return {
    bomId: 'bom-1',
    bomName: 'Foundation Cream',
    bomVersion: '1.0',
    items: [
      {
        productId: 'prod-pgpr',
        productCode: 'PGPR',
        productName: 'PGPR',
        quantity: 0.05,
        unit: 'kg',
        // The load-bearing value: this is the BOM's approved cost and must be
        // what production books, whatever `Product.costPrice` says.
        unitCost: 550,
        wastePercentage: 2,
      },
      {
        productId: 'prod-glycerin',
        productCode: 'GLY',
        productName: 'Glycerin',
        quantity: 0.02,
        unit: 'kg',
        // An explicit zero is a REAL declared cost (free / internally supplied).
        // It must survive the rules, not be mistaken for an unpriced line.
        unitCost: 0,
      },
    ],
    totalCost: 28.1,
    snapshottedAt: Timestamp.now(),
    ...over,
  };
}

/** A production order with no `bomSnapshot` — the pre-migration shape. */
function legacyOrder(over: Record<string, unknown> = {}) {
  return {
    orderNumber: 'PO-0001',
    productId: 'prod-fg',
    bomId: 'bom-1',
    quantity: 100,
    producedQuantity: 0,
    status: 'pending',
    createdBy: 'someone-else',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...over,
  };
}

async function seedOrder(data: Record<string, unknown>) {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'production_orders', ORDER_ID), data);
  });
}

async function readStored() {
  const snap = await getDoc(doc(db('writer'), 'production_orders', ORDER_ID));
  return snap.exists() ? (snap.data() as Record<string, unknown>) : undefined;
}

await assertRealFirestoreEmulator(PROJECT_ID);

beforeAll(async () => {
  const rulesPath = path.resolve(__dirname, '../../..', 'firestore.rules');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: HOST, port: PORT },
  });
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const [key, role] of Object.entries(ROLES)) {
      await setDoc(doc(d, 'roles', `bs-role-${key}`), {
        name: `BS ${key}`, permissions: role.permissions, isSystem: false,
      });
      await setDoc(doc(d, 'users', ACTORS[key]), {
        firebaseUid: ACTORS[key],
        email: `${key}@example.com`,
        displayName: key,
        roleId: `bs-role-${key}`,
        isActive: true,
        deletedAt: null,
      });
    }
  });
});

afterEach(async () => {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await deleteDoc(doc(ctx.firestore(), 'production_orders', ORDER_ID));
  });
});

describe('PRODUCTION ORDER bomSnapshot — creation', () => {
  it('accepts an order created WITH a snapshot and persists it intact', async () => {
    const snapshot = bomSnapshot();
    await assertSucceeds(setDoc(doc(db('writer'), 'production_orders', ORDER_ID), legacyOrder({ bomSnapshot: snapshot })));

    const stored = await readStored();
    const persisted = stored?.bomSnapshot as Record<string, unknown>;
    expect(persisted).toBeDefined();
    expect(persisted.bomId).toBe('bom-1');
    expect(persisted.bomVersion).toBe('1.0');
    const items = persisted.items as { productId: string; unitCost: number }[];
    expect(items).toHaveLength(2);
    // The two values the whole policy turns on.
    expect(items[0]!.unitCost).toBe(550);
    expect(items[1]!.unitCost).toBe(0);
  });

  it('accepts an order created WITHOUT a snapshot (pre-migration shape still creates)', async () => {
    await assertSucceeds(setDoc(doc(db('writer'), 'production_orders', ORDER_ID), legacyOrder()));
    expect((await readStored())?.bomSnapshot).toBeUndefined();
  });

  // NOTE on the two tests just below: per-LINE pricing is NOT asserted here, and
  // that is a real limitation rather than an oversight. Firestore rules have no
  // list-iteration builtin, so `snap.items.all(...)` fails the whole expression
  // closed on every create AND update ("Function not found: [all]" plus the
  // 1000-expression ceiling) rather than only on a malformed snapshot. The
  // line-level contract is therefore enforced at the single write site instead —
  // `ProductionService.createProductionOrder` and the backfill script both run
  // the snapshot through `ProductionService.validateAndTotalBomItems`, the same
  // boundary `createBom` uses. See `productionOrderBomSnapshot.costing.test.ts`
  // for that half.

  it('refuses an empty snapshot — a BOM always has at least one component line', async () => {
    await assertFails(setDoc(doc(db('writer'), 'production_orders', ORDER_ID), legacyOrder({
      bomSnapshot: bomSnapshot({ items: [] }),
    })));
  });

  it('refuses creation without production:write', async () => {
    await assertFails(setDoc(doc(db('reader'), 'production_orders', ORDER_ID), legacyOrder({
      bomSnapshot: bomSnapshot(),
    })));
  });
});

describe('PRODUCTION ORDER bomSnapshot — immutability once written', () => {
  it('refuses to REPLACE the snapshot on an order that already has one', async () => {
    await seedOrder(legacyOrder({ status: 'approved', bomSnapshot: bomSnapshot() }));

    // The tempting abuse: re-point the cost basis at a cheaper BOM.
    await assertFails(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot({
        bomId: 'bom-cheap',
        items: [{ productId: 'prod-pgpr', quantity: 0.05, unit: 'kg', unitCost: 1 }],
      }),
      updatedAt: serverTimestamp(),
    }));

    const persisted = (await readStored())?.bomSnapshot as Record<string, unknown>;
    expect(persisted.bomId).toBe('bom-1');
    expect((persisted.items as { unitCost: number }[])[0]!.unitCost).toBe(550);
  });

  it('refuses a snapshot rewrite smuggled through a status transition', async () => {
    await seedOrder(legacyOrder({ status: 'pending', bomSnapshot: bomSnapshot() }));

    // `pending -> approved` is a legitimate branch. Bundling a snapshot rewrite
    // into it must still fail: the transition does not license a cost change.
    await assertFails(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      status: 'approved',
      approvedBy: ACTORS.writer,
      approvedAt: serverTimestamp(),
      bomSnapshot: bomSnapshot({ items: [{ productId: 'prod-pgpr', quantity: 9, unit: 'kg', unitCost: 999 }] }),
      updatedAt: serverTimestamp(),
    }));

    const stored = await readStored();
    expect(stored?.status).toBe('pending');
    expect(((stored?.bomSnapshot as { items: { unitCost: number }[] }).items)[0]!.unitCost).toBe(550);
  });

  it('refuses a snapshot rewrite on a COMPLETED order (its cost is posted and frozen)', async () => {
    await seedOrder(legacyOrder({
      status: 'completed',
      producedQuantity: 100,
      bomSnapshot: bomSnapshot(),
      totalMaterialCost: 2810,
      materialIssueEntryId: 'JE-1',
    }));

    await assertFails(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot({ items: [{ productId: 'prod-pgpr', quantity: 1, unit: 'kg', unitCost: 1 }] }),
      updatedAt: serverTimestamp(),
    }));

    expect(((await readStored())?.bomSnapshot as { items: { unitCost: number }[] }).items[0]!.unitCost).toBe(550);
  });

  it('still permits the post-completion cost tracking the completion flow writes', async () => {
    await seedOrder(legacyOrder({
      status: 'completed',
      producedQuantity: 100,
      bomSnapshot: bomSnapshot(),
      totalMaterialCost: 2810,
    }));

    // Guard against the new branch having broken the EXISTING completed ->
    // completed cost-key allowance. `bomSnapshot` is deliberately absent from that
    // list, so this must succeed while a snapshot write in the same request does
    // not.
    await assertSucceeds(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      totalMaterialCost: 2810.5,
      unitCost: 28.105,
      materialIssueEntryId: 'JE-9',
      updatedAt: serverTimestamp(),
    }));

    const stored = await readStored();
    expect(stored?.totalMaterialCost).toBe(2810.5);
    expect(stored?.materialIssueEntryId).toBe('JE-9');
    expect(((stored?.bomSnapshot as { items: { unitCost: number }[] }).items)[0]!.unitCost).toBe(550);
  });

  it('refuses a snapshot rewrite without production:write', async () => {
    await seedOrder(legacyOrder({ status: 'approved', bomSnapshot: bomSnapshot() }));
    await assertFails(updateDoc(doc(db('reader'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot({ items: [{ productId: 'p', quantity: 1, unitCost: 2 }] }),
      updatedAt: serverTimestamp(),
    }));
  });
});

describe('PRODUCTION ORDER bomSnapshot — the one-time in-flight backfill', () => {
  it('attaches a snapshot to a legacy in-flight order (this is the migration path)', async () => {
    await seedOrder(legacyOrder({ status: 'processing' }));

    await assertSucceeds(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot(),
      updatedAt: serverTimestamp(),
    }));

    const persisted = (await readStored())?.bomSnapshot as Record<string, unknown>;
    expect(persisted.bomId).toBe('bom-1');
    expect((persisted.items as { unitCost: number }[])[0]!.unitCost).toBe(550);
  });

  it('covers every in-flight status the migration targets', async () => {
    for (const status of ['pending', 'approved', 'processing', 'partially_completed'] as const) {
      await seedOrder(legacyOrder({ status }));
      await assertSucceeds(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
        bomSnapshot: bomSnapshot(),
        updatedAt: serverTimestamp(),
      }), `status ${status} must be backfillable`);
      expect((await readStored())?.bomSnapshot).toBeDefined();
      await testEnv!.withSecurityRulesDisabled(async (ctx) => {
        await deleteDoc(doc(ctx.firestore(), 'production_orders', ORDER_ID));
      });
    }
  });

  it('is IDEMPOTENT: refuses to overwrite a snapshot the backfill already wrote', async () => {
    await seedOrder(legacyOrder({ status: 'processing', bomSnapshot: bomSnapshot() }));

    // A rerun must not silently re-price an order. The `!resource.data.bomSnapshot`
    // guard turns the second pass into a refusal rather than a rewrite.
    await assertFails(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot({ items: [{ productId: 'prod-pgpr', quantity: 0.05, unit: 'kg', unitCost: 42 }] }),
      updatedAt: serverTimestamp(),
    }));

    expect(((await readStored())?.bomSnapshot as { items: { unitCost: number }[] }).items[0]!.unitCost).toBe(550);
  });

  it('refuses to backfill a COMPLETED order (its cost is already posted)', async () => {
    await seedOrder(legacyOrder({ status: 'completed', producedQuantity: 100, totalMaterialCost: 2810 }));

    await assertFails(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot(),
      updatedAt: serverTimestamp(),
    }));

    expect((await readStored())?.bomSnapshot).toBeUndefined();
  });

  it('refuses to backfill a CANCELLED order', async () => {
    await seedOrder(legacyOrder({ status: 'cancelled' }));
    await assertFails(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot(),
      updatedAt: serverTimestamp(),
    }));
    expect((await readStored())?.bomSnapshot).toBeUndefined();
  });

  it('refuses to backfill without production:write', async () => {
    await seedOrder(legacyOrder({ status: 'processing' }));
    await assertFails(updateDoc(doc(db('reader'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot(),
      updatedAt: serverTimestamp(),
    }));
  });

  it('cannot be used to SMUGGLE other field changes through the backfill branch', async () => {
    await seedOrder(legacyOrder({ status: 'processing' }));

    // The backfill branch is restricted to `bomSnapshot` + `updatedAt`. Bundling a
    // quantity or cost change must fail even though the snapshot itself is valid —
    // otherwise the migration path becomes a general-purpose write.
    await assertFails(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot(),
      quantity: 9999,
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot(),
      totalMaterialCost: 1,
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot(),
      createdBy: 'attacker',
      updatedAt: serverTimestamp(),
    }));

    // Nothing landed: the order is untouched, not partially written.
    const stored = await readStored();
    expect(stored?.bomSnapshot).toBeUndefined();
    expect(stored?.quantity).toBe(100);
    expect(stored?.totalMaterialCost).toBeUndefined();
    expect(stored?.createdBy).toBe('someone-else');
  });

  it('refuses a backfill whose total is negative', async () => {
    await seedOrder(legacyOrder({ status: 'processing' }));
    await assertFails(updateDoc(doc(db('writer'), 'production_orders', ORDER_ID), {
      bomSnapshot: bomSnapshot({ totalCost: -1 }),
      updatedAt: serverTimestamp(),
    }));
  });
});
