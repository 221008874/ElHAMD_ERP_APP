/**
 * SNAPSHOT-AUTHORITATIVE BOM COSTING — the invariants, end to end.
 *
 * The failure this suite exists to prevent: a production order's material cost
 * changing when nothing about its formula changed. Under the previous policy a
 * later edit to any component's `Product.costPrice` silently re-priced in-flight
 * and future production — reported cases were PGPR (BOM 550, master 250 → booked
 * 250), cocoa (BOM 490, master 510 → booked 510) and glycerin (BOM 0, master 250 →
 * booked 250, overriding a declared-free line). None of those were BOM edits, so
 * none appeared anywhere a user could see or approve.
 *
 * Each case below is one of those numbers, plus the structural guarantees that
 * keep them true:
 *
 *   A  PGPR        BOM 550 / master 250 → production costs 550
 *   B  cocoa       BOM 490 / master 510 → production costs 490
 *   C  glycerin    BOM   0 / master 250 → production costs 0
 *   D  the cost sheet and material costing share ONE basis
 *   E  the snapshot is written at order creation
 *   F  mutating the BOM after the order does not re-price it
 *   G  mutating the product master after the order does not re-price it
 *   H  a backfilled in-flight order is equally immune
 *   I  an explicit zero stays legal and is never converted
 *
 * D matters as much as A-C: the display side was ALWAYS correct (the 21.58 the
 * factory reads off the cost sheet), and the defect was the divergence at ledger
 * posting. If the two ever drift apart again, the sheet stops predicting the
 * ledger and the whole premise of the change is lost.
 *
 * `MaterialCostingService.test.ts` covers the service's own contract in depth. This
 * file exists for the CROSS-DOCUMENT invariants — that a snapshot is written at
 * creation, that it survives later edits to two different documents, and that the
 * display path agrees with the ledger path.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { bomItemsToCostInput, computeCostSheet } from '../../lib/bomCostSheet';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: [
    'accounting:read', 'accounting:write', 'accounting:post',
    'production:write', 'production:approve',
    'inventory:read', 'inventory:write', 'inventory:transfer',
    'procurement:write', 'sales:write',
  ] as unknown as string[],
}));

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    for (const c of activeConstraints) {
      if (c.op === '==' && docVal[c.field] !== c.value) return false;
    }
    return true;
  }

  return {
    collection: (_db: unknown, name: string) => {
      if (!mockStore.data[name]) mockStore.data[name] = {};
      return { id: name, col: name, collectionName: name };
    },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) {
        const ref = first as { collectionName?: string; id: string };
        return { col: ref.collectionName ?? ref.id, id: genId() };
      }
      if (third === undefined) return { col: second, id: genId() };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const docData = mockStore.data[ref.col]?.[ref.id];
      if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      activeConstraints = [];
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      if (qObj.constraints && Array.isArray(qObj.constraints)) {
        activeConstraints = qObj.constraints as { field: string; op: string; value: unknown }[];
      }
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (activeConstraints.length > 0) {
        entries = entries.filter(([, d]) => matchesConstraints(d as Record<string, unknown>));
      }
      return {
        docs: entries.map(([id, d]) => ({ id, data: () => { const { id: _i, ...rest } = d; return rest; } })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
    }),
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as never) && 'op' in (c as never)) {
          parsed.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })),
    },
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = [];
      return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
            }
          });
        },
        delete: (ref: { col: string; id: string }) => {
          ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
        },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
    runTransaction: vi.fn(async (_db: unknown, fn: (tx: Record<string, unknown>) => Promise<unknown>) => {
      const txOps: (() => void)[] = [];
      const transaction = {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
            }
          });
        },
        get: vi.fn(async (ref: { col: string; id: string }) => {
          const docData = mockStore.data[ref.col]?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
        }),
      };
      const result = await fn(transaction);
      txOps.forEach((op) => op());
      return result;
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

let poCounter = 0;
vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn().mockImplementation(() => {
      poCounter++;
      return poCounter === 1 ? 'PO-000001' : `JE-${String(poCounter).padStart(4, '0')}`;
    }),
  },
}));

const { productionService } = await import('../ProductionService');
const { materialCostingService } = await import('../MaterialCostingService');

// ── Seed helpers ────────────────────────────────────────────────────────────

function line(
  productId: string, code: string, name: string,
  quantity: number, unitCost: number, wastePercentage?: number,
) {
  return { productId, productCode: code, productName: name, quantity, unit: 'kg', unitCost, wastePercentage };
}

/** Waste-inclusive total, matching `ProductionService.bomTotalCost`. */
function totalOf(items: Record<string, unknown>[]): number {
  return Math.round(items.reduce(
    (s, i) => s + (i.unitCost as number) * (i.quantity as number) * (1 + ((i.wastePercentage as number) ?? 0) / 100),
    0,
  ) * 100) / 100;
}

function seedProduct(id: string, code: string, name: string, costPrice: number) {
  const col = COLLECTIONS.PRODUCTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id, code, name, costPrice, unitPrice: costPrice * 1.5, unit: 'kg', isActive: true,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedBom(id: string, productId: string, name: string, items: Record<string, unknown>[], over: Record<string, unknown> = {}) {
  const col = COLLECTIONS.BOMS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id, productId, name, version: '1.0', status: 'active',
    items, totalCost: totalOf(items), createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...over,
  };
}

function seedOrder(id: string, bomId: string, over: Record<string, unknown> = {}) {
  const col = COLLECTIONS.PRODUCTION_ORDERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id, orderNumber: 'PO-0001', bomId, productId: 'prod-fg',
    status: 'processing', producedQuantity: 1, quantity: 100,
    createdBy: 'user-1', createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...over,
  };
}

/** Freeze the order's cost basis, exactly as `createProductionOrder` does. */
function freezeSnapshot(orderId: string, bomId: string) {
  const bom = mockStore.data[COLLECTIONS.BOMS]![bomId]!;
  const order = mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]![orderId]!;
  order.bomSnapshot = {
    bomId,
    bomName: bom.name,
    bomVersion: bom.version,
    items: bom.items,
    totalCost: bom.totalCost,
    snapshottedAt: mockTimestamp,
  };
}

/** Rewrite a BOM's items in place — what a revision approval does. */
function reviseBom(bomId: string, items: Record<string, unknown>[]) {
  const bom = mockStore.data[COLLECTIONS.BOMS]![bomId]!;
  bom.items = items;
  bom.totalCost = totalOf(items);
}

function setProductCost(productId: string, costPrice: unknown) {
  const product = mockStore.data[COLLECTIONS.PRODUCTS]![productId];
  if (!product) return;
  product.costPrice = costPrice;
}

function readOrder(orderId: string): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]![orderId]!;
}

function readBom(bomId: string): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.BOMS]![bomId]!;
}

beforeEach(() => {
  mockStore.data = {};
  mockStore.docCounter = 0;
  poCounter = 0;
  vi.clearAllMocks();
});

// ═══════════════════════════════════════════════════════════════════════════

describe('SNAPSHOT AUTHORITY — the reported divergences (A, B, C, I)', () => {
  it('A — PGPR: a BOM of 550 is booked at 550 even though the master says 250', async () => {
    seedProduct('prod-pgpr', 'PGPR', 'PGPR', 250);
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 550)]);
    seedOrder('po-1', 'bom-1');
    freezeSnapshot('po-1', 'bom-1');

    const result = await materialCostingService.computeMaterialCost('po-1');

    expect(result.items[0]!.unitCost).toBe(550);
    expect(result.items[0]!.costSource).toBe('bom_snapshot');
    expect(result.totalMaterialCost).toBe(550);
  });

  it('B — cocoa: a BOM of 490 stays 490 even though the master says 510', async () => {
    // The inverse direction is what proves this is not "prefer the cheaper
    // source": a cost RISE caused by nothing the user did is equally wrong.
    seedProduct('prod-cocoa', 'COCOA', 'Dark Cocoa', 510);
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [line('prod-cocoa', 'COCOA', 'Dark Cocoa', 1, 490)]);
    seedOrder('po-1', 'bom-1');
    freezeSnapshot('po-1', 'bom-1');

    const result = await materialCostingService.computeMaterialCost('po-1');

    expect(result.items[0]!.unitCost).toBe(490);
    expect(result.totalMaterialCost).toBe(490);
  });

  it('C / I — glycerin: a declared-free line of 0 stays 0; the master 250 is ignored', async () => {
    seedProduct('prod-pgpr', 'PGPR', 'PGPR', 250);
    seedProduct('prod-glycerin', 'GLY', 'Glycerin', 250);
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [
      line('prod-pgpr', 'PGPR', 'PGPR', 1, 550),
      line('prod-glycerin', 'GLY', 'Glycerin', 1, 0),
    ]);
    seedOrder('po-1', 'bom-1');
    freezeSnapshot('po-1', 'bom-1');

    const result = await materialCostingService.computeMaterialCost('po-1');

    expect(result.items.map((i) => i.unitCost)).toEqual([550, 0]);
    expect(result.totalMaterialCost).toBe(550);
    // Every line reports the BOM as its source — there is no second source left.
    expect(result.items.every((i) => i.costSource === 'bom_snapshot')).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe('SNAPSHOT AUTHORITY — the snapshot is written at creation (E)', () => {
  it('E — createProductionOrder freezes the BOM onto the order it creates', async () => {
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [
      line('prod-pgpr', 'PGPR', 'PGPR', 0.05, 550, 2),
    ]);
    const bomId = 'bom-1';

    await productionService.createProductionOrder({ productId: 'prod-fg', bomId, quantity: 100 });

    const orderId = Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!)[0]!;
    const snapshot = readOrder(orderId).bomSnapshot as {
      bomId: string; bomName: string; bomVersion: string;
      items: { unitCost: number }[]; totalCost: number; snapshottedAt: unknown;
    };

    expect(snapshot).toBeDefined();
    expect(snapshot.bomId).toBe(bomId);
    expect(snapshot.bomName).toBe('Foundation Cream');
    expect(snapshot.bomVersion).toBe('1.0');
    expect(snapshot.snapshottedAt).toBeDefined();
    expect(snapshot.items).toHaveLength(1);
  });

  it('E — order creation REFUSES a BOM with no component lines', async () => {
    // `createProductionOrder` validates the BOM it freezes: an unpriced or empty
    // basis produces an order that can never complete, and Firestore rules cannot
    // check this (no list iteration), so the write site is the only enforcement
    // point. `firestore.rules` checks the snapshot's structure, not its contents.
    seedBom('bom-1', 'prod-fg', 'Empty BOM', []);

    await expect(
      productionService.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 100 }),
    ).rejects.toThrow(/at least one component line/);

    expect(Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] ?? {})).toHaveLength(0);
  });

  it('E — order creation REFUSES a BOM line with no cost', async () => {
    const { unitCost: _dropped, ...unpriced } = line('prod-pgpr', 'PGPR', 'PGPR', 1, 550);
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [unpriced]);

    await expect(
      productionService.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 100 }),
    ).rejects.toThrow(/unit cost is required/);

    expect(Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] ?? {})).toHaveLength(0);
  });

  it('E — the snapshot total is RE-DERIVED from the items, not copied from the BOM document', async () => {
    // A BOM whose stored `totalCost` disagrees with its own lines must not freeze
    // that wrong figure — the snapshot has to be internally consistent.
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [
      line('prod-pgpr', 'PGPR', 'PGPR', 1, 100),
    ]);
    mockStore.data[COLLECTIONS.BOMS]!['bom-1']!.totalCost = 999999;

    await productionService.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 100 });

    const orderId = Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!)[0]!;
    expect((readOrder(orderId).bomSnapshot as { totalCost: number }).totalCost).toBe(100);
  });

  it('E — the snapshot carries every line, each unitCost, and the BOM total', async () => {
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [
      line('prod-pgpr', 'PGPR', 'PGPR', 0.05, 550, 2),
      line('prod-cocoa', 'COCOA', 'Dark Cocoa', 0.03, 490),
      line('prod-glycerin', 'GLY', 'Glycerin', 0.02, 0),
    ]);

    // A master cost that disagrees with the BOM must NOT enter the snapshot.
    seedProduct('prod-pgpr', 'PGPR', 'PGPR', 250);

    await productionService.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 100 });

    const orderId = Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!)[0]!;
    const snapshot = readOrder(orderId).bomSnapshot as {
      items: { unitCost: number }[]; totalCost: number;
    };

    expect(snapshot.items.map((i) => i.unitCost)).toEqual([550, 490, 0]);
    // Waste-inclusive, per batch: 0.05*550*1.02 + 0.03*490 + 0.02*0
    expect(snapshot.totalCost).toBe(42.75);
    expect(snapshot.totalCost).toBe(readBom('bom-1').totalCost);
  });

  it('E — the snapshot is a copy, not a live reference to the BOM array', async () => {
    // If the snapshot shared the array object, a later in-place mutation would
    // reach the order. It is a frozen COPY, so a revision cannot reach back.
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 550)]);

    await productionService.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 100 });

    const orderId = Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!)[0]!;
    const snapshot = readOrder(orderId).bomSnapshot as { items: { unitCost: number }[] };

    reviseBom('bom-1', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 999)]);

    expect(snapshot.items[0]!.unitCost).toBe(550);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe('SNAPSHOT AUTHORITY — later mutations cannot re-price an order (F, G, H)', () => {
  it('F — revise the BOM after the order: the order keeps its original cost', async () => {
    seedProduct('prod-pgpr', 'PGPR', 'PGPR', 250);
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 550)]);
    seedOrder('po-1', 'bom-1');
    freezeSnapshot('po-1', 'bom-1');

    // A revision approval rewrites the BOM in place — the exact mutation that used
    // to reach in-flight orders.
    reviseBom('bom-1', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 999)]);

    const result = await materialCostingService.computeMaterialCost('po-1');
    expect(result.items[0]!.unitCost).toBe(550);
    expect(result.totalMaterialCost).toBe(550);
  });

  it('F — a revision that ADDS a component does not add it to an open order', async () => {
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 550)]);
    seedOrder('po-1', 'bom-1');
    freezeSnapshot('po-1', 'bom-1');

    reviseBom('bom-1', [
      line('prod-pgpr', 'PGPR', 'PGPR', 1, 550),
      line('prod-new', 'NEW', 'Newly Added Component', 1, 100),
    ]);

    const result = await materialCostingService.computeMaterialCost('po-1');
    expect(result.items).toHaveLength(1);
    expect(result.totalMaterialCost).toBe(550);
  });

  it('F — a revision that REMOVES a component does not drop it from an open order', async () => {
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [
      line('prod-pgpr', 'PGPR', 'PGPR', 1, 550),
      line('prod-cocoa', 'COCOA', 'Dark Cocoa', 1, 490),
    ]);
    seedOrder('po-1', 'bom-1');
    freezeSnapshot('po-1', 'bom-1');

    reviseBom('bom-1', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 550)]);

    const result = await materialCostingService.computeMaterialCost('po-1');
    expect(result.items).toHaveLength(2);
    expect(result.totalMaterialCost).toBe(1040);
  });

  it('G — change the product master after the order: the cost is unchanged', async () => {
    seedProduct('prod-pgpr', 'PGPR', 'PGPR', 250);
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 550)]);
    seedOrder('po-1', 'bom-1');
    freezeSnapshot('po-1', 'bom-1');

    for (const masterCost of [999, 1, 0, Number.NaN, -10]) {
      setProductCost('prod-pgpr', masterCost);
      const result = await materialCostingService.computeMaterialCost('po-1');
      expect(result.items[0]!.unitCost).toBe(550);
      expect(result.totalMaterialCost).toBe(550);
    }
  });

  it('G — deleting the product master entirely does not affect the cost', async () => {
    // The strongest form: the costing path must not depend on the master existing.
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 550)]);
    seedOrder('po-1', 'bom-1');
    freezeSnapshot('po-1', 'bom-1');

    const result = await materialCostingService.computeMaterialCost('po-1');
    expect(result.totalMaterialCost).toBe(550);
  });

  it('H — a backfilled in-flight order is immune to a later BOM revision', async () => {
    // The migration path: an order predating the snapshot, given one from the
    // CURRENT BOM. It is then exactly as immutable as a natively-snapshotted one.
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 550)]);
    seedOrder('po-1', 'bom-1', { status: 'approved', producedQuantity: 0 });
    freezeSnapshot('po-1', 'bom-1');

    reviseBom('bom-1', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 42)]);

    const result = await materialCostingService.computeMaterialCost('po-1', 10);
    expect(result.items[0]!.unitCost).toBe(550);
    expect(result.totalMaterialCost).toBe(5500);
  });

  it('a legacy order with NO snapshot still completes, from the live BOM', async () => {
    // Deliberately not frozen. An order raised between deploy and backfill must not
    // become un-completable; it resolves to the BOM, which is the pre-migration
    // behaviour. Not a supported steady state, but better than a hard failure.
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [line('prod-pgpr', 'PGPR', 'PGPR', 1, 550)]);
    seedOrder('po-1', 'bom-1');

    const result = await materialCostingService.computeMaterialCost('po-1');
    expect(result.items[0]!.unitCost).toBe(550);
    expect(readOrder('po-1').bomSnapshot).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe('SNAPSHOT AUTHORITY — one basis across display and ledger (D)', () => {
  it('D — the cost sheet and material costing agree on the same unitCost basis', async () => {
    // The display side was always right: the factory reads its figure off the cost
    // sheet. The defect was that the ledger used a different number. This asserts
    // the two cannot diverge — the sheet stops predicting the ledger otherwise.
    seedProduct('prod-pgpr', 'PGPR', 'PGPR', 250);
    seedProduct('prod-cocoa', 'COCOA', 'Dark Cocoa', 510);
    seedProduct('prod-glycerin', 'GLY', 'Glycerin', 250);
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [
      line('prod-pgpr', 'PGPR', 'PGPR', 0.05, 550, 2),
      line('prod-cocoa', 'COCOA', 'Dark Cocoa', 0.03, 490),
      line('prod-glycerin', 'GLY', 'Glycerin', 0.02, 0),
    ]);
    seedOrder('po-1', 'bom-1', { producedQuantity: 1000 });
    freezeSnapshot('po-1', 'bom-1');

    const result = await materialCostingService.computeMaterialCost('po-1');
    const sheet = computeCostSheet(bomItemsToCostInput(readBom('bom-1').items as never));

    // The sheet's per-line unit prices ARE the BOM's own figures.
    expect(sheet.rows.map((r) => r.unitPrice)).toEqual([550, 490, 0]);

    // Line for line: same unit cost, and the same waste-adjusted quantity. The
    // sheet is expressed PER UNIT OF OUTPUT (its `quantity` column is per finished
    // unit) while `requiredQuantity` is absolute for the whole run, so they differ
    // by the produced quantity — which is exactly the conversion `effectiveCostPerUnit`
    // already performs.
    for (const [index, row] of sheet.rows.entries()) {
      const item = result.items[index]!;
      expect(item.unitCost).toBe(row.unitPrice);
      expect(item.requiredQuantity).toBeCloseTo(row.quantity * result.producedQuantity * (1 + row.wastePercentage / 100), 2);
      expect(item.totalCost).toBeCloseTo(row.effectiveTotal * result.producedQuantity, 2);
    }

    // And in total. `effectiveTotalCost` is the cost of ONE batch (its quantities
    // are per finished unit), while `totalMaterialCost` covers the whole run — so
    // the ledger figure is the batch figure scaled by the run.
    //
    // Deliberately NOT comparing against `costPerUnit`: that helper divides by the
    // total BOM QUANTITY (0.1 kg here), giving 427.5 per kg of mix, whereas
    // `totalMaterialCost / producedQuantity` is per FINISHED UNIT. Two different
    // denominators by design — asserting they match would be asserting a unit bug.
    expect(result.totalMaterialCost).toBeCloseTo(sheet.totals.effectiveTotalCost * result.producedQuantity, 2);
  });

  it('D — an explicit zero appears as zero on the sheet, not as the master price', async () => {
    seedProduct('prod-glycerin', 'GLY', 'Glycerin', 250);
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', [line('prod-glycerin', 'GLY', 'Glycerin', 1, 0)]);

    const sheet = computeCostSheet(bomItemsToCostInput(readBom('bom-1').items as never));

    expect(sheet.rows[0]!.unitPrice).toBe(0);
    expect(sheet.totals.totalCost).toBe(0);
  });

  it('D — the BOM total stored at creation is the same figure the sheet totals', async () => {
    const items = [
      line('prod-pgpr', 'PGPR', 'PGPR', 0.05, 550, 2),
      line('prod-cocoa', 'COCOA', 'Dark Cocoa', 0.03, 490),
      line('prod-glycerin', 'GLY', 'Glycerin', 0.02, 0),
    ];
    seedBom('bom-1', 'prod-fg', 'Foundation Cream', items);

    await productionService.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 100 });

    const orderId = Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!)[0]!;
    const snapshotTotal = (readOrder(orderId).bomSnapshot as { totalCost: number }).totalCost;
    const sheetTotal = computeCostSheet(bomItemsToCostInput(items as never)).totals.effectiveTotalCost;

    expect(snapshotTotal).toBeCloseTo(sheetTotal, 2);
  });
});
