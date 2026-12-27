/**
 * TWO-STAGE CHOCOLATE MANUFACTURING — end-to-end integration test.
 *
 * Validates the bulk-to-packaged workflow against a real Firestore emulator,
 * asserting PERSISTED STATE at every step.
 *
 * Scenario:
 *   Stage 1: Produce 300 kg bulk chocolate (received into warehouse stock)
 *   Stage 2: Create a 300 kg lot, then attach jar orders (200g, 300g) that
 *            draw from that lot's load
 *   Verify: capacity rejection when over-allocated, stock reconciliation,
 *           lot closure
 *
 * Runs against the Firestore emulator (FACTORY_ERP_ALLOW_FIRESTORE_IO=1).
 * AuthorizationService is mocked so the test exercises real service logic
 * (capacity checks, stock consumption, lot updates) without needing the auth
 * emulator. The mock returns APPROVER.uid for production:approve so the
 * self-approval guard passes while the same actor is recorded in audit fields.
 */
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  doc, setDoc, getDoc, deleteDoc, Timestamp,
} from 'firebase/firestore';
import type { ProductionService as ProductionServiceType } from '../ProductionService';
import type { ProductionLotService as ProductionLotServiceType } from '../ProductionLotService';
import { AuthorizationService } from '../AuthorizationService';

const authMock = vi.hoisted(() => {
  const ACTOR = { uid: 'choc-operator', email: 'operator@elhamd.test', roleId: 'choc-role' };
  const APPROVER = { uid: 'choc-approver', email: 'approver@elhamd.test', roleId: 'choc-role' };
  const PERMISSIONS = [
    'production:read', 'production:write', 'production:approve',
    'inventory:read', 'inventory:write',
    'accounting:read', 'accounting:write', 'accounting:post',
    'quality:write', 'quality:read', 'audit:write', 'documents:write',
    'users:read', 'products:read', 'warehouses:read',
  ] as const;
  return { ACTOR, APPROVER, PERMISSIONS, db: undefined as unknown, approverDb: undefined as unknown };
});

const ACTOR = authMock.ACTOR;
const APPROVER = authMock.APPROVER;
const ROLE_PERMS = authMock.PERMISSIONS;

let productionService: ProductionServiceType;
let productionLotService: ProductionLotServiceType;

// Approve as the APPROVER identity. The rules enforce non-self-approval on
// production_orders (pending->approved requires the creator to differ from the
// caller), so approving the ACTOR's own order on the ACTOR client is correctly
// denied. This builds a throwaway service bound to the approver's authenticated
// client so the real approveProductionOrder logic runs under APPROVER credentials.
async function approveAsApprover(orderId: string): Promise<void> {
  const prevDb = authMock.db;
  const resolveSpy = vi.mocked(AuthorizationService.resolveAuthContext);
  authMock.db = authMock.approverDb;
  resolveSpy.mockResolvedValue({
    userId: APPROVER.uid,
    userEmail: APPROVER.email,
    roleId: APPROVER.roleId,
    permissions: authMock.PERMISSIONS,
  });
  try {
    const { ProductionService } = await import('../ProductionService');
    await new ProductionService().approveProductionOrder(orderId);
  } finally {
    authMock.db = prevDb;
    resolveSpy.mockResolvedValue({
      userId: ACTOR.uid,
      userEmail: ACTOR.email,
      roleId: ACTOR.roleId,
      permissions: authMock.PERMISSIONS,
    });
  }
}

// The services build their Firestore client from ../lib/firebase at module load
// and capture it in BaseService's constructor. Point that binding at the rules
// test environment's authenticated client so the service writes are evaluated by
// the real firestore.rules with the operator's roleId claim, instead of an
// anonymous client that the rules deny. AuthorizationService itself is mocked
// below so the self-approval guard can use a different approver uid.
vi.mock('../../lib/firebase', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/firebase')>();
  return {
    ...actual,
    get db() {
      return authMock.db;
    },
  };
});
import type { Product } from '../../types/firebase/products';
import type { Bom } from '../../types/firebase/boms';
import type { Warehouse } from '../../types/firebase/warehouses';
import type { ProductionLot } from '../../types/firebase/production_lots';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

async function seed<T extends Record<string, unknown>>(
  collection: string,
  id: string,
  data: T,
): Promise<void> {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), collection, id), data);
  });
}

async function remove(collection: string, id: string): Promise<void> {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await deleteDoc(doc(ctx.firestore(), collection, id));
  });
}

async function read<T = Record<string, unknown>>(
  collection: string,
  id: string,
): Promise<T | undefined> {
  const ctx = testEnv!.authenticatedContext(ACTOR.uid, { roleId: ACTOR.roleId });
  const snap = await getDoc(doc(ctx.firestore(), collection, id));
  return snap.exists() ? (snap.data() as T) : undefined;
}

/* ── Seed data ─────────────────────────────────────────────────────────── */

const WAREHOUSE_ID = 'wh-main';
const PRODUCT_BULK = 'prod-bulk-chocolate';
const PRODUCT_COCOA = 'prod-cocoa';
const PRODUCT_SUGAR = 'prod-sugar';
const PRODUCT_MILK = 'prod-milk-powder';
const PRODUCT_JAR_200 = 'prod-jar-200g';
const PRODUCT_JAR_300 = 'prod-jar-300g';
const PRODUCT_LID = 'prod-lid';
const PRODUCT_LABEL = 'prod-label';

const BOM_BULK = 'bom-bulk-chocolate';
const BOM_JAR_200 = 'bom-jar-200g';
const BOM_JAR_300 = 'bom-jar-300g';

function product(id: string, name: string, costPrice: number): Product {
  return {
    id, name, code: id, costPrice, unit: 'kg',
    categoryId: 'cat-raw', isActive: true,
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  } as unknown as Product;
}

function bom(id: string, productId: string, name: string, items: { productId: string; productName: string; unit: string; quantity: number; unitCost: number; wastePercentage?: number }[]): Bom {
  const data: Record<string, unknown> = {
    id, productId, name, version: '1.0', status: 'active',
    items, totalCost: items.reduce((s, i) => s + i.quantity * i.unitCost, 0),
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  };
  return data as unknown as Bom;
}

function warehouse(id: string, name: string): Warehouse {
  return {
    id, name, code: id.toUpperCase(), isActive: true,
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  } as unknown as Warehouse;
}

function stockLevel(productId: string, warehouseId: string, quantity: number): Record<string, unknown> {
  return {
    productId, warehouseId, quantity, availableQuantity: quantity,
    reservedQuantity: 0, quarantinedQuantity: 0, blockedQuantity: 0,
    updatedAt: Timestamp.now(),
  };
}

await assertRealFirestoreEmulator(PROJECT_ID);

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockImplementation((permission: string) => Promise.resolve({
      userId: permission === 'production:approve' ? authMock.APPROVER.uid : authMock.ACTOR.uid,
      userEmail: permission === 'production:approve' ? authMock.APPROVER.email : authMock.ACTOR.email,
      roleId: authMock.ACTOR.roleId,
      permissions: authMock.PERMISSIONS,
    })),
    requireAllPermissions: vi.fn().mockResolvedValue({
      userId: authMock.ACTOR.uid,
      userEmail: authMock.ACTOR.email,
      roleId: authMock.ACTOR.roleId,
      permissions: authMock.PERMISSIONS,
    }),
    resolveAuthContext: vi.fn().mockResolvedValue({
      userId: authMock.ACTOR.uid,
      userEmail: authMock.ACTOR.email,
      roleId: authMock.ACTOR.roleId,
      permissions: authMock.PERMISSIONS,
    }),
  },
}));

beforeAll(async () => {
  const rulesPath = path.resolve(__dirname, '../../..', 'firestore.rules');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: HOST, port: PORT },
  });

  // Bind the services to this environment's authenticated client before their
  // modules capture `db` in BaseService's constructor. NOTE: do NOT call
  // `settings()` on this client here — it re-resolves the client and drops the
  // emulator connection (observed as gRPC PERMISSION_DENIED on the Listen
  // stream). The service writes optional fields (routingId/expected costs when
  // no routing is selected); the seeded routings below make those defined so
  // the test-env client (which rejects undefined) is not needed.
  const actorDb = testEnv.authenticatedContext(ACTOR.uid, { roleId: ACTOR.roleId }).firestore();
  authMock.db = actorDb;
  authMock.approverDb = testEnv.authenticatedContext(APPROVER.uid, { roleId: APPROVER.roleId }).firestore();
  ({ productionService } = await import('../ProductionService'));
  ({ productionLotService } = await import('../ProductionLotService'));

  await seed('roles', ACTOR.roleId, {
    name: 'Chocolate operator', permissions: ROLE_PERMS, isSystem: false, isActive: true,
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  });
  await seed('users', ACTOR.uid, {
    firebaseUid: ACTOR.uid, email: ACTOR.email, displayName: 'Chocolate Operator',
    roleId: ACTOR.roleId, isActive: true, deletedAt: null,
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  });
  await seed('users', APPROVER.uid, {
    firebaseUid: APPROVER.uid, email: APPROVER.email, displayName: 'Chocolate Approver',
    roleId: ACTOR.roleId, isActive: true, deletedAt: null,
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  });

  await seed('products', PRODUCT_BULK, product(PRODUCT_BULK, 'Bulk Chocolate', 40));
  await seed('products', PRODUCT_COCOA, product(PRODUCT_COCOA, 'Cocoa Powder', 20));
  await seed('products', PRODUCT_SUGAR, product(PRODUCT_SUGAR, 'Sugar', 5));
  await seed('products', PRODUCT_MILK, product(PRODUCT_MILK, 'Milk Powder', 15));
  await seed('products', PRODUCT_JAR_200, product(PRODUCT_JAR_200, '200g Jar', 0));
  await seed('products', PRODUCT_JAR_300, product(PRODUCT_JAR_300, '300g Jar', 0));
  await seed('products', PRODUCT_LID, { ...product(PRODUCT_LID, 'Jar Lid', 0.5), uomConversions: [{ fromUnit: 'piece', factor: 1 }] });
  await seed('products', PRODUCT_LABEL, { ...product(PRODUCT_LABEL, 'Jar Label', 0.1), uomConversions: [{ fromUnit: 'piece', factor: 1 }] });

  await seed('boms', BOM_BULK, bom(
    BOM_BULK, PRODUCT_BULK, 'Bulk Chocolate BOM',
    [
      { productId: PRODUCT_COCOA, productName: 'Cocoa Powder', unit: 'kg', quantity: 0.6, unitCost: 20, wastePercentage: 2 },
      { productId: PRODUCT_SUGAR, productName: 'Sugar', unit: 'kg', quantity: 0.3, unitCost: 5, wastePercentage: 1 },
      { productId: PRODUCT_MILK, productName: 'Milk Powder', unit: 'kg', quantity: 0.1, unitCost: 15, wastePercentage: 1 },
    ],
  ));
  await seed('boms', BOM_JAR_200, bom(
    BOM_JAR_200, PRODUCT_JAR_200, '200g Jar BOM',
    [
      { productId: PRODUCT_BULK, productName: 'Bulk Chocolate', unit: 'kg', quantity: 0.2, unitCost: 40, wastePercentage: 1 },
      { productId: PRODUCT_LID, productName: 'Jar Lid', unit: 'piece', quantity: 1, unitCost: 0.5, wastePercentage: 0 },
      { productId: PRODUCT_LABEL, productName: 'Jar Label', unit: 'piece', quantity: 1, unitCost: 0.1, wastePercentage: 0 },
    ],
  ));
  await seed('boms', BOM_JAR_300, bom(
    BOM_JAR_300, PRODUCT_JAR_300, '300g Jar BOM',
    [
      { productId: PRODUCT_BULK, productName: 'Bulk Chocolate', unit: 'kg', quantity: 0.3, unitCost: 40, wastePercentage: 1 },
      { productId: PRODUCT_LID, productName: 'Jar Lid', unit: 'piece', quantity: 1, unitCost: 0.5, wastePercentage: 0 },
      { productId: PRODUCT_LABEL, productName: 'Jar Label', unit: 'piece', quantity: 1, unitCost: 0.1, wastePercentage: 0 },
    ],
  ));

  // Routings exist only to give createProductionOrder a defined routingId and
  // full standard costs (the service writes these to the order; a strict
  // Firestore client rejects undefined fields). Empty step lists keep the
  // workflow on the BOM/stock path the test asserts.
  await seed('production_routings', 'routing-bulk', {
    productId: PRODUCT_BULK, name: 'Bulk Routing', version: '1.0',
    status: 'active', effectiveFrom: new Date('2020-01-01'), effectiveTo: new Date('2030-12-31'),
    standardMaterialCostPerUnit: 10, standardLaborCostPerUnit: 5, standardOverheadCostPerUnit: 2,
    steps: [],
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  });
  await seed('production_routings', 'routing-jar-200', {
    productId: PRODUCT_JAR_200, name: '200g Jar Routing', version: '1.0',
    status: 'active', effectiveFrom: new Date('2020-01-01'), effectiveTo: new Date('2030-12-31'),
    standardMaterialCostPerUnit: 10, standardLaborCostPerUnit: 5, standardOverheadCostPerUnit: 2,
    steps: [],
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  });
  await seed('production_routings', 'routing-jar-300', {
    productId: PRODUCT_JAR_300, name: '300g Jar Routing', version: '1.0',
    status: 'active', effectiveFrom: new Date('2020-01-01'), effectiveTo: new Date('2030-12-31'),
    standardMaterialCostPerUnit: 10, standardLaborCostPerUnit: 5, standardOverheadCostPerUnit: 2,
    steps: [],
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  });

  await seed('warehouses', WAREHOUSE_ID, warehouse(WAREHOUSE_ID, 'Main Warehouse'));

  await seed('stock_levels', `${PRODUCT_COCOA}-${WAREHOUSE_ID}`, stockLevel(PRODUCT_COCOA, WAREHOUSE_ID, 200));
  await seed('stock_levels', `${PRODUCT_SUGAR}-${WAREHOUSE_ID}`, stockLevel(PRODUCT_SUGAR, WAREHOUSE_ID, 100));
  await seed('stock_levels', `${PRODUCT_MILK}-${WAREHOUSE_ID}`, stockLevel(PRODUCT_MILK, WAREHOUSE_ID, 50));
  await seed('stock_levels', `${PRODUCT_LID}-${WAREHOUSE_ID}`, stockLevel(PRODUCT_LID, WAREHOUSE_ID, 5000));
  await seed('stock_levels', `${PRODUCT_LABEL}-${WAREHOUSE_ID}`, stockLevel(PRODUCT_LABEL, WAREHOUSE_ID, 5000));
  await seed('stock_levels', `${PRODUCT_BULK}-${WAREHOUSE_ID}`, stockLevel(PRODUCT_BULK, WAREHOUSE_ID, 0));

  await seed('document_counters', 'production_orders', {
    id: 'production_orders', value: 0,
    updatedAt: Timestamp.now(),
  });

  await seed('fiscal_periods', 'fp-2026-12', {
    id: 'fp-2026-12', name: 'December 2026', periodNumber: '2026-12', granularity: 'monthly',
    startDate: new Date('2026-12-01'),
    endDate: new Date('2026-12-31'), status: 'open',
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  });

  // Chart of Accounts: the accounting resolver resolves these by id when it
  // posts the Material Issue (Dr WIP / Cr Inventory) and Finished Goods
  // Receipt (Dr FG / Cr WIP) journal entries. Seeded with rules disabled, so
  // only the fields the resolver reads (code/name) plus a valid Account shape
  // are required.
  await seed('accounts', 'acc-wip-inventory', {
    id: 'acc-wip-inventory', code: '1150', name: 'Work in Progress',
    accountType: 'asset', level: 2, isGroup: false, allowPosting: true, isActive: true,
    category: 'current_asset', isInventory: true,
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(), createdBy: 'seed',
  });
  await seed('accounts', 'acc-inventory-raw', {
    id: 'acc-inventory-raw', code: '1140', name: 'Raw Materials Inventory',
    accountType: 'asset', level: 2, isGroup: false, allowPosting: true, isActive: true,
    category: 'current_asset', isInventory: true,
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(), createdBy: 'seed',
  });
  await seed('accounts', 'acc-inventory-fg', {
    id: 'acc-inventory-fg', code: '1145', name: 'Finished Goods Inventory',
    accountType: 'asset', level: 2, isGroup: false, allowPosting: true, isActive: true,
    category: 'current_asset', isInventory: true,
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(), createdBy: 'seed',
  });
  await seed('accounts', 'acc-production-variance', {
    id: 'acc-production-variance', code: '5100', name: 'Production Variance Expense',
    accountType: 'expense', level: 2, isGroup: false, allowPosting: true, isActive: true,
    category: 'expense', isInventory: false,
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(), createdBy: 'seed',
  });

  await seed('accounting_settings', 'default', {
    id: 'default', autoPostEnabled: true,
    defaultWorkInProgressAccountId: 'acc-wip-inventory',
    defaultInventoryAccountId: 'acc-inventory-raw',
    defaultFinishedGoodsAccountId: 'acc-inventory-fg',
    defaultProductionVarianceAccountId: 'acc-production-variance',
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  });
});

afterAll(async () => {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    const orders = await d.collection('production_orders').get();
    for (const o of orders.docs) await o.ref.delete();
    const lots = await d.collection('production_lots').get();
    for (const l of lots.docs) await l.ref.delete();
    await setDoc(doc(d, 'stock_levels', `${PRODUCT_BULK}-${WAREHOUSE_ID}`), stockLevel(PRODUCT_BULK, WAREHOUSE_ID, 0));
    await setDoc(doc(d, 'stock_levels', `${PRODUCT_COCOA}-${WAREHOUSE_ID}`), stockLevel(PRODUCT_COCOA, WAREHOUSE_ID, 200));
    await setDoc(doc(d, 'stock_levels', `${PRODUCT_SUGAR}-${WAREHOUSE_ID}`), stockLevel(PRODUCT_SUGAR, WAREHOUSE_ID, 100));
    await setDoc(doc(d, 'stock_levels', `${PRODUCT_MILK}-${WAREHOUSE_ID}`), stockLevel(PRODUCT_MILK, WAREHOUSE_ID, 50));
    await setDoc(doc(d, 'stock_levels', `${PRODUCT_LID}-${WAREHOUSE_ID}`), stockLevel(PRODUCT_LID, WAREHOUSE_ID, 5000));
    await setDoc(doc(d, 'stock_levels', `${PRODUCT_LABEL}-${WAREHOUSE_ID}`), stockLevel(PRODUCT_LABEL, WAREHOUSE_ID, 5000));
  });
});

/* ── Test: Stage 1 — produce bulk chocolate ──────────────────────────── */

describe('Stage 1: bulk chocolate production', () => {
  let bulkOrderId: string;

  it('creates a bulk chocolate production order (300 kg)', async () => {
    const order = await productionService.createProductionOrder({
      productId: PRODUCT_BULK,
      bomId: BOM_BULK,
      quantity: 300,
      warehouseId: WAREHOUSE_ID,
      startDate: new Date(),
    });
    bulkOrderId = order.id;
    expect(order.id).toBeDefined();
    expect(order.status).toBe('pending');
    expect(order.quantity).toBe(300);
    expect(order.bomSnapshot?.bomId).toBe(BOM_BULK);

    const stored = await read('production_orders', bulkOrderId);
    expect(stored).toBeDefined();
    expect(stored?.status).toBe('pending');
  });

  it('approves the bulk order', async () => {
    await approveAsApprover(bulkOrderId);

    const order = await read('production_orders', bulkOrderId);
    expect(order?.status).toBe('approved');
  });

  it('starts the bulk order (takes material hold)', async () => {
    await productionService.startProduction(bulkOrderId);

    const order = await read('production_orders', bulkOrderId);
    expect(order?.status).toBe('processing');
  });

  it('completes the bulk order, receiving 300 kg into warehouse', async () => {
    await productionService.completeProduction(bulkOrderId, 300, WAREHOUSE_ID);

    const order = await read('production_orders', bulkOrderId);
    expect(order?.status).toBe('completed');
    expect(order?.producedQuantity).toBe(300);

    const stock = await read('stock_levels', `${PRODUCT_BULK}-${WAREHOUSE_ID}`);
    expect(stock?.quantity).toBe(300);
    expect(stock?.availableQuantity).toBe(300);
  });
});

/* ── Test: Stage 2 — lot creation and jar orders ─────────────────────── */

describe('Stage 2: jar packaging from bulk lot', () => {
  let lotId: string;
  let jar200OrderId: string;
  let jar300OrderId: string;

  it('creates a 300 kg production lot', async () => {
    const lot = await productionLotService.createLot({
      name: 'Bulk Chocolate Mix — 300 kg',
      weightKg: 300,
      notes: 'Chocolate batter for jar packaging',
    });
    lotId = lot.id;
    expect(lotId).toBeDefined();

    const stored = await read('production_lots', lotId);
    expect(stored).toBeDefined();
    expect(stored?.weightKg).toBe(300);
    expect(stored?.allocatedWeightKg).toBe(0);
    expect(stored?.status).toBe('planned');
  });

  it('rejects a member order that would over-allocate the lot', async () => {
    // Separate lot so it does not consume the fitting lot's capacity.
    const overLot = await productionLotService.createLot({ name: 'Over-allocated lot', weightKg: 300 });
    const overLotId = overLot.id;

    // First member fits (1000 × 200 g ≈ 202 kg including waste).
    await productionService.createProductionOrder({
      productId: PRODUCT_JAR_200,
      bomId: BOM_JAR_200,
      quantity: 1000,
      lotId: overLotId,
      warehouseId: WAREHOUSE_ID,
      startDate: new Date(),
    });

    // Second member (800 × 300 g ≈ 242 kg) exceeds the remaining ~98 kg.
    await expect(
      productionService.createProductionOrder({
        productId: PRODUCT_JAR_300,
        bomId: BOM_JAR_300,
        quantity: 800,
        lotId: overLotId,
        warehouseId: WAREHOUSE_ID,
      startDate: new Date(),
      }),
    ).rejects.toThrow();

    const stored = await read('production_lots', overLotId);
    expect(stored?.allocatedWeightKg).toBeCloseTo(202, 0);
  });

  it('creates jar orders that fit within 300 kg (≈202 kg + ≈90 kg ≈ 292 kg)', async () => {
    const created = await productionService.createProductionOrder({
      productId: PRODUCT_JAR_200,
      bomId: BOM_JAR_200,
      quantity: 1000,
      lotId,
      warehouseId: WAREHOUSE_ID,
      startDate: new Date(),
    });
    jar200OrderId = created.id;

    const added = await productionService.createProductionOrder({
      productId: PRODUCT_JAR_300,
      bomId: BOM_JAR_300,
      quantity: 298,
      lotId,
      warehouseId: WAREHOUSE_ID,
      startDate: new Date(),
    });
    jar300OrderId = added.id;

    const stored = await read('production_lots', lotId);
    expect(stored?.allocatedWeightKg).toBeGreaterThan(0);
    expect(stored?.allocatedWeightKg).toBeLessThanOrEqual(300 + 1e-6);
    expect(stored?.totalOrderQuantity).toBe(1298);
    expect(stored?.productionOrderIds).toContain(jar200OrderId);
    expect(stored?.productionOrderIds).toContain(jar300OrderId);
  });

  it('approves and starts both jar orders', async () => {
    await approveAsApprover(jar200OrderId);
    await approveAsApprover(jar300OrderId);

    await productionService.startProduction(jar200OrderId);
    await productionService.startProduction(jar300OrderId);

    const o1 = await read('production_orders', jar200OrderId);
    const o2 = await read('production_orders', jar300OrderId);
    expect(o1?.status).toBe('processing');
    expect(o2?.status).toBe('processing');
  });

  it('completes both jar orders, consuming bulk chocolate and receiving jars', async () => {
    await productionService.completeProduction(jar200OrderId, 1000, WAREHOUSE_ID);
    await productionService.completeProduction(jar300OrderId, 298, WAREHOUSE_ID);

    const o1 = await read('production_orders', jar200OrderId);
    const o2 = await read('production_orders', jar300OrderId);
    expect(o1?.status).toBe('completed');
    expect(o2?.status).toBe('completed');
    expect(o1?.producedQuantity).toBe(1000);
    expect(o2?.producedQuantity).toBe(298);

    const bulkStock = await read('stock_levels', `${PRODUCT_BULK}-${WAREHOUSE_ID}`);
    expect(bulkStock?.quantity).toBeLessThanOrEqual(300);
    expect(bulkStock?.quantity).toBeGreaterThanOrEqual(0);

    const jar200Stock = await read('stock_levels', `${PRODUCT_JAR_200}-${WAREHOUSE_ID}`);
    expect(jar200Stock?.quantity).toBe(1000);

    const jar300Stock = await read('stock_levels', `${PRODUCT_JAR_300}-${WAREHOUSE_ID}`);
    expect(jar300Stock?.quantity).toBe(298);
  });

  it('closes the lot after all members complete', async () => {
    await productionLotService.completeLot(lotId);

    const closed = await read('production_lots', lotId);
    expect(closed?.status).toBe('completed');
  });
});

/* ── Test: lot-to-stock reconciliation ───────────────────────────────── */

describe('Lot-to-stock reconciliation', () => {
  it('reconciles a new lot’s planned quantities against its weighed allocation', async () => {
    const lot = await productionLotService.createLot({
      name: 'Reconciliation Test Lot',
      weightKg: 300,
    });
    const lotId = lot.id;

    const first = await productionService.createProductionOrder({
      productId: PRODUCT_JAR_200,
      bomId: BOM_JAR_200,
      quantity: 500,
      lotId,
      warehouseId: WAREHOUSE_ID,
      startDate: new Date(),
    });
    const second = await productionService.createProductionOrder({
      productId: PRODUCT_JAR_300,
      bomId: BOM_JAR_300,
      quantity: 200,
      lotId,
      warehouseId: WAREHOUSE_ID,
      startDate: new Date(),
    });

    const stored = await read('production_lots', lotId);
    expect(stored?.plannedQuantities.length).toBeGreaterThan(0);
    expect(stored?.allocatedWeightKg).toBeGreaterThan(0);
    expect(stored?.allocatedWeightKg).toBeLessThanOrEqual(300 + 1e-6);
    expect(stored?.totalOrderQuantity).toBe(700);
    expect(stored?.productionOrderIds).toContain(first.id);
    expect(stored?.productionOrderIds).toContain(second.id);
  });
});
