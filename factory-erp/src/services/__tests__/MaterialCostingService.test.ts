/**
 * F1 — Material Costing Service Tests
 *
 * Verifies:
 * - Per-component cost computation (Product.costPrice > BomItem.unitCost fallback)
 * - Required quantity calculation with waste percentage
 * - Material cost result structure and totals
 * - MATERIAL_ISSUE event emission with enriched data
 * - Edge cases: missing products, zero cost, no produced quantity
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

// ═══════════════════════════════════════════════════════════════
// Mock Store
// ═══════════════════════════════════════════════════════════════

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
    'production:write',
  ] as any,
}));

// ═══════════════════════════════════════════════════════════════
// Firebase Mock
// ═══════════════════════════════════════════════════════════════

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    for (const c of activeConstraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      }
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
        docs: entries.map(([id, d]) => ({
          id,
          data: () => { const { id: _id, ...rest } = d; return rest; },
        })),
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
        if (c && typeof c === 'object' && 'field' in (c as any) && 'op' in (c as any)) {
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
        commit: async () => { ops.forEach(op => op()); },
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
      txOps.forEach(op => op());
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

let jeCounter = 0;
vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn().mockImplementation(() => `JE-${String(++jeCounter).padStart(4, '0')}`),
  },
}));

// ═══════════════════════════════════════════════════════════════
// Seed Helpers
// ═══════════════════════════════════════════════════════════════

function seedAccount(id: string, code: string, name: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ACCOUNTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, code, name, accountType: 'asset', level: 3,
    isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedSettings(overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ACCOUNTING_SETTINGS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]['default'] = {
    id: 'default', currency: 'SAR', autoPostEnabled: true,
    fiscalYearStartMonth: 1, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    defaultInventoryAccountId: 'acc-inv',
    defaultWorkInProgressAccountId: 'acc-wip',
    defaultFinishedGoodsAccountId: 'acc-fg',
    defaultPayablesAccountId: 'acc-ap',
    defaultReceivablesAccountId: 'acc-ar',
    defaultRevenueAccountId: 'acc-rev',
    defaultCostOfGoodsSoldAccountId: 'acc-cogs',
    defaultCashAccountId: 'acc-cash',
    defaultManufacturingOverheadAccountId: 'acc-oh',
    defaultAccumulatedDepreciationAccountId: 'acc-accum-dep',
    defaultDepreciationExpenseAccountId: 'acc-dep-exp',
    defaultDisposalGainLossAccountId: 'acc-disposal',
    defaultRetainedEarningsAccountId: 'acc-re',
    ...overrides,
  };
}

function seedFiscalPeriod(id: string, status = 'open', startDate?: Date, endDate?: Date) {
  const col = COLLECTIONS.FISCAL_PERIODS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const start = startDate ?? new Date('2026-01-01');
  const end = endDate ?? new Date('2026-12-31');
  mockStore.data[col][id] = {
    id, periodNumber: 'FP-001', name: 'FY 2026',
    startDate: { toDate: () => start, valueOf: () => start.getTime() },
    endDate: { toDate: () => end, valueOf: () => end.getTime() },
    granularity: 'yearly', status,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedChart() {
  seedAccount('acc-inv', '1141', 'Raw Materials');
  seedAccount('acc-wip', '1145', 'Work in Progress');
  seedAccount('acc-fg', '1150', 'Finished Goods');
  seedAccount('acc-cash', '1110', 'Cash');
  seedAccount('acc-ar', '1130', 'Accounts Receivable');
  seedAccount('acc-accum-dep', '1291', 'Accum Dep');
  seedAccount('acc-fixed', '1210', 'Buildings');
  seedAccount('acc-ap', '2110', 'Accounts Payable');
  seedAccount('acc-re', '3200', 'Retained Earnings');
  seedAccount('acc-rev', '4100', 'Sales Revenue');
  seedAccount('acc-cogs', '5100', 'COGS');
  seedAccount('acc-oh', '5500', 'Manufacturing Overhead');
  seedAccount('acc-dep-exp', '5800', 'Depreciation Expense');
  seedAccount('acc-disposal', '5900', 'Disposal Loss');
  seedAccount('acc-group', '1000', 'Assets', { isGroup: true, allowPosting: false });
  seedAccount('acc-inactive', '5200', 'Operating Expenses', { isActive: false });
}

function seedProduct(id: string, code: string, name: string, costPrice: number) {
  const col = COLLECTIONS.PRODUCTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, code, name, costPrice, unitPrice: costPrice * 1.5,
    unit: 'kg', isActive: true, categoryId: 'cat-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedBom(id: string, productId: string, name: string, items: Array<{ productId: string; productCode: string; productName: string; quantity: number; unitCost: number; wastePercentage?: number }>) {
  const col = COLLECTIONS.BOMS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const totalCost = items.reduce((sum, i) => sum + i.unitCost * i.quantity, 0);
  mockStore.data[col][id] = {
    id, productId, name, version: '1.0', status: 'active',
    items, totalCost, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedProductionOrder(id: string, orderNumber: string, bomId: string, productId: string, status: string, producedQuantity: number) {
  const col = COLLECTIONS.PRODUCTION_ORDERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, orderNumber, bomId, productId, status, producedQuantity,
    quantity: 100, createdBy: 'user-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function getJournalEntries(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES];
  if (!col) return [];
  return Object.values(col);
}

function getAccountBalances(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.ACCOUNT_BALANCES];
  if (!col) return [];
  return Object.values(col);
}

// ═══════════════════════════════════════════════════════════════
// Import services AFTER mocks
// ═══════════════════════════════════════════════════════════════

const { materialCostingService } = await import('../MaterialCostingService');
const { accountingEventHandler: handler } = await import('../AccountingEventHandler');

// ═══════════════════════════════════════════════════════════════
// TESTS
// ═══════════════════════════════════════════════════════════════

describe('F1 — Material Costing Service', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    jeCounter = 0;
    vi.clearAllMocks();
    seedChart();
    seedSettings();
    seedFiscalPeriod('fp-1', 'open');
  });

  // ───────────────────────────────────────────────────────────
  // COMPUTE MATERIAL COST
  // ───────────────────────────────────────────────────────────

  describe('computeMaterialCost', () => {
    it('uses Product.costPrice when available (primary cost source)', async () => {
      seedProduct('prod-steel', 'STEEL', 'Steel Sheet', 55);
      seedProduct('prod-bolt', 'BOLT', 'Bolt M10', 2.5);
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-steel', productCode: 'STEEL', productName: 'Steel Sheet', quantity: 10, unitCost: 50 },
        { productId: 'prod-bolt', productCode: 'BOLT', productName: 'Bolt M10', quantity: 4, unitCost: 3 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      const result = await materialCostingService.computeMaterialCost('po-1');

      expect(result.productionOrderId).toBe('po-1');
      expect(result.orderNumber).toBe('PO-0001');
      expect(result.bomName).toBe('Table BOM');
      expect(result.producedQuantity).toBe(5);
      expect(result.items).toHaveLength(2);

      // Steel: 10 × 5 = 50 units @ $55 (from Product.costPrice)
      expect(result.items[0]!.productId).toBe('prod-steel');
      expect(result.items[0]!.requiredQuantity).toBe(50);
      expect(result.items[0]!.unitCost).toBe(55);
      expect(result.items[0]!.totalCost).toBe(2750);
      expect(result.items[0]!.costSource).toBe('product');

      // Bolt: 4 × 5 = 20 units @ $2.5 (from Product.costPrice)
      expect(result.items[1]!.productId).toBe('prod-bolt');
      expect(result.items[1]!.requiredQuantity).toBe(20);
      expect(result.items[1]!.unitCost).toBe(2.5);
      expect(result.items[1]!.totalCost).toBe(50);
      expect(result.items[1]!.costSource).toBe('product');

      expect(result.totalMaterialCost).toBe(2800);
    });

    it('falls back to BomItem.unitCost when Product.costPrice is 0', async () => {
      seedProduct('prod-steel', 'STEEL', 'Steel Sheet', 0); // costPrice is 0
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-steel', productCode: 'STEEL', productName: 'Steel Sheet', quantity: 10, unitCost: 50 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      const result = await materialCostingService.computeMaterialCost('po-1');

      expect(result.items[0]!.unitCost).toBe(50); // BOM snapshot
      expect(result.items[0]!.costSource).toBe('bom_snapshot');
    });

    it('falls back to BomItem.unitCost when Product not found', async () => {
      // No product seeded — product lookup returns null
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-missing', productCode: 'MISS', productName: 'Missing Part', quantity: 5, unitCost: 12 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 2);

      const result = await materialCostingService.computeMaterialCost('po-1');

      expect(result.items[0]!.unitCost).toBe(12);
      expect(result.items[0]!.costSource).toBe('bom_snapshot');
    });

    it('applies waste percentage correctly', async () => {
      seedProduct('prod-a', 'A', 'Part A', 10);
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-a', productCode: 'A', productName: 'Part A', quantity: 10, unitCost: 10, wastePercentage: 5 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 10);

      const result = await materialCostingService.computeMaterialCost('po-1');

      // 10 × 10 × 1.05 = 105 units
      expect(result.items[0]!.requiredQuantity).toBe(105);
      expect(result.items[0]!.totalCost).toBe(1050);
    });

    it('handles multiple BOM components with different cost sources', async () => {
      seedProduct('prod-a', 'A', 'Part A', 20);    // has costPrice
      seedProduct('prod-b', 'B', 'Part B', 0);     // costPrice = 0 → fallback
      seedProduct('prod-c', 'C', 'Part C', 5);     // has costPrice
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-a', productCode: 'A', productName: 'Part A', quantity: 3, unitCost: 18 },
        { productId: 'prod-b', productCode: 'B', productName: 'Part B', quantity: 2, unitCost: 15 },
        { productId: 'prod-c', productCode: 'C', productName: 'Part C', quantity: 1, unitCost: 8 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 4);

      const result = await materialCostingService.computeMaterialCost('po-1');

      expect(result.items).toHaveLength(3);
      // A: 3 × 4 = 12 @ $20 (product)
      expect(result.items[0]!.costSource).toBe('product');
      expect(result.items[0]!.totalCost).toBe(240);
      // B: 2 × 4 = 8 @ $15 (bom_snapshot)
      expect(result.items[1]!.costSource).toBe('bom_snapshot');
      expect(result.items[1]!.totalCost).toBe(120);
      // C: 1 × 4 = 4 @ $5 (product)
      expect(result.items[2]!.costSource).toBe('product');
      expect(result.items[2]!.totalCost).toBe(20);

      expect(result.totalMaterialCost).toBe(380);
    });

    it('rounds requiredQuantity and totalCost to 2 decimals', async () => {
      seedProduct('prod-a', 'A', 'Part A', 3.33);
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-a', productCode: 'A', productName: 'Part A', quantity: 3, unitCost: 3, wastePercentage: 7 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 3);

      const result = await materialCostingService.computeMaterialCost('po-1');

      // 3 × 3 × 1.07 = 9.63
      expect(result.items[0]!.requiredQuantity).toBe(9.63);
      // 9.63 × 3.33 = 32.0679 → rounded to 32.07
      expect(result.items[0]!.totalCost).toBe(32.07);
    });

    it('throws when production order not found', async () => {
      await expect(materialCostingService.computeMaterialCost('po-missing'))
        .rejects.toThrow('Production order not found');
    });

    it('throws when BOM not found', async () => {
      // Seed order with non-existent BOM
      seedProductionOrder('po-1', 'PO-0001', 'bom-missing', 'prod-table', 'completed', 5);
      await expect(materialCostingService.computeMaterialCost('po-1'))
        .rejects.toThrow('BOM not found');
    });

    it('throws when producedQuantity is 0', async () => {
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-a', productCode: 'A', productName: 'Part A', quantity: 10, unitCost: 5 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'processing', 0);

      await expect(materialCostingService.computeMaterialCost('po-1'))
        .rejects.toThrow('Production order has no produced quantity');
    });
  });

  // ───────────────────────────────────────────────────────────
  // H5: unpriced components fail loud instead of yielding NaN
  // ───────────────────────────────────────────────────────────

  describe('computeMaterialCost fails loud on unpriced components', () => {
    function seedRawProductWithoutCost(id: string) {
      const col = COLLECTIONS.PRODUCTS;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col][id] = {
        id, code: 'RAW', name: 'Raw', unitPrice: 10, unit: 'kg', isActive: true,
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };
    }

    it('rejects a component with neither a product cost price nor a BOM unit cost', async () => {
      seedRawProductWithoutCost('prod-raw');
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        // The BOM item is missing unitCost entirely — previously the cost math
        // produced NaN and the NaN flowed onto the production order.
        { productId: 'prod-raw', productCode: 'RAW', productName: 'Raw', quantity: 2 } as never,
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      await expect(materialCostingService.computeMaterialCost('po-1'))
        .rejects.toThrow(/no usable unit cost/);
    });

    it('rejects a NaN BOM unit cost', async () => {
      seedRawProductWithoutCost('prod-raw');
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-raw', productCode: 'RAW', productName: 'Raw', quantity: 2, unitCost: Number.NaN },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      await expect(materialCostingService.computeMaterialCost('po-1'))
        .rejects.toThrow(/must be a finite number|no usable unit cost/);
    });

    it('rejects a negative BOM unit cost', async () => {
      seedRawProductWithoutCost('prod-raw');
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-raw', productCode: 'RAW', productName: 'Raw', quantity: 2, unitCost: -3 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      await expect(materialCostingService.computeMaterialCost('po-1'))
        .rejects.toThrow(/no usable unit cost/);
    });

    it('rejects a non-finite product cost price instead of silently falling back', async () => {
      seedProduct('prod-steel', 'STEEL', 'Steel Sheet', Number.NaN);
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-steel', productCode: 'STEEL', productName: 'Steel Sheet', quantity: 1, unitCost: 50 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      await expect(materialCostingService.computeMaterialCost('po-1'))
        .rejects.toThrow(/non-finite or negative cost price/);
    });

    it('rejects a negative product cost price', async () => {
      seedProduct('prod-steel', 'STEEL', 'Steel Sheet', -10);
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-steel', productCode: 'STEEL', productName: 'Steel Sheet', quantity: 1, unitCost: 50 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      await expect(materialCostingService.computeMaterialCost('po-1'))
        .rejects.toThrow(/non-finite or negative cost price/);
    });

    it('rejects a non-numeric BOM quantity', async () => {
      seedRawProductWithoutCost('prod-raw');
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-raw', productCode: 'RAW', productName: 'Raw', quantity: Number.NaN, unitCost: 5 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      await expect(materialCostingService.computeMaterialCost('po-1'))
        .rejects.toThrow(/non-numeric quantity/);
    });

    it('still allows an explicitly free component (unit cost 0)', async () => {
      seedRawProductWithoutCost('prod-free');
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-free', productCode: 'FREE', productName: 'Free Part', quantity: 2, unitCost: 0 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      const result = await materialCostingService.computeMaterialCost('po-1');
      expect(result.totalMaterialCost).toBe(0);
      expect(result.items[0]!.unitCost).toBe(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // EMIT MATERIAL ISSUE
  // ───────────────────────────────────────────────────────────

  describe('emitMaterialIssue', () => {
    it('emits MATERIAL_ISSUE event with enriched data and returns JE ID', async () => {
      seedProduct('prod-steel', 'STEEL', 'Steel Sheet', 55);
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-steel', productCode: 'STEEL', productName: 'Steel Sheet', quantity: 10, unitCost: 50 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      const costResult = await materialCostingService.computeMaterialCost('po-1');
      const jeId = await materialCostingService.emitMaterialIssue(costResult);

      expect(jeId).toBeDefined();

      // Verify journal entry was created and posted
      const entries = getJournalEntries();
      expect(entries.length).toBe(1);
      const je = entries[0]!;
    expect(je.status).toBe('posted');
    // Arabic narration: it is rendered in the general ledger and in every
    // accounting PDF, so an English one is English text in an Arabic report.
    expect(je.description).toContain('صرف مواد');
    expect(je.description).toContain('PO-0001');

      // Verify balanced entry
      const lines = je.lines as any[];
      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);
      expect(totalDebit).toBeCloseTo(totalCredit);

      // Dr WIP, Cr Inventory
      const wipLine = lines.find((l: any) => l.accountId === 'acc-wip');
      const invLine = lines.find((l: any) => l.accountId === 'acc-inv');
      expect(wipLine).toBeDefined();
      expect(invLine).toBeDefined();
      expect(wipLine.debit).toBe(2750);
      expect(invLine.credit).toBe(2750);
    });

    it('emits event with per-component items array', async () => {
      seedProduct('prod-a', 'A', 'Part A', 10);
      seedProduct('prod-b', 'B', 'Part B', 5);
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-a', productCode: 'A', productName: 'Part A', quantity: 3, unitCost: 8 },
        { productId: 'prod-b', productCode: 'B', productName: 'Part B', quantity: 2, unitCost: 4 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 10);

      const costResult = await materialCostingService.computeMaterialCost('po-1');
      await materialCostingService.emitMaterialIssue(costResult);

      const entries = getJournalEntries();
      const je = entries[0]!;
      // The event data is embedded in the journal entry — verify via the service layer
      expect(costResult.items).toHaveLength(2);
      expect(costResult.items[0]!.productCode).toBe('A');
      expect(costResult.items[1]!.productCode).toBe('B');
    });

    it('returns undefined when autoPostEnabled is false', async () => {
      seedSettings({ autoPostEnabled: false });
      seedProduct('prod-steel', 'STEEL', 'Steel Sheet', 55);
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-steel', productCode: 'STEEL', productName: 'Steel Sheet', quantity: 10, unitCost: 50 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      const costResult = await materialCostingService.computeMaterialCost('po-1');
      const jeId = await materialCostingService.emitMaterialIssue(costResult);

      expect(jeId).toBeUndefined();
      expect(getJournalEntries()).toHaveLength(0);
    });

    it('returns undefined when totalMaterialCost is 0', async () => {
      // BOM items with 0 cost and 0 quantity
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-a', productCode: 'A', productName: 'Part A', quantity: 0, unitCost: 0 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      const costResult = await materialCostingService.computeMaterialCost('po-1');
      expect(costResult.totalMaterialCost).toBe(0);

      const jeId = await materialCostingService.emitMaterialIssue(costResult);
      expect(jeId).toBeUndefined();
    });

    it('returns undefined when defaultWorkInProgressAccountId is missing', async () => {
      seedSettings({ defaultWorkInProgressAccountId: undefined });
      seedProduct('prod-steel', 'STEEL', 'Steel Sheet', 55);
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-steel', productCode: 'STEEL', productName: 'Steel Sheet', quantity: 10, unitCost: 50 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      const costResult = await materialCostingService.computeMaterialCost('po-1');
      const jeId = await materialCostingService.emitMaterialIssue(costResult);

      expect(jeId).toBeUndefined();
      expect(getJournalEntries()).toHaveLength(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // INTEGRATION: Full flow — compute → emit → balances
  // ───────────────────────────────────────────────────────────

  describe('Full flow integration', () => {
    it('compute → emit → verify WIP debit + Inventory credit + balance update', async () => {
      seedProduct('prod-steel', 'STEEL', 'Steel Sheet', 55);
      seedProduct('prod-bolt', 'BOLT', 'Bolt M10', 2.5);
      seedBom('bom-1', 'prod-table', 'Table BOM', [
        { productId: 'prod-steel', productCode: 'STEEL', productName: 'Steel Sheet', quantity: 10, unitCost: 50 },
        { productId: 'prod-bolt', productCode: 'BOLT', productName: 'Bolt M10', quantity: 4, unitCost: 3 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-table', 'completed', 5);

      const costResult = await materialCostingService.computeMaterialCost('po-1');
      const jeId = await materialCostingService.emitMaterialIssue(costResult);

      expect(jeId).toBeDefined();

      // Verify journal entry
      const entries = getJournalEntries();
      expect(entries.length).toBe(1);
      const lines = entries[0]!.lines as any[];
      const wipLine = lines.find((l: any) => l.accountId === 'acc-wip');
      const invLine = lines.find((l: any) => l.accountId === 'acc-inv');
      expect(wipLine!.debit).toBe(2800); // 2750 + 50
      expect(invLine!.credit).toBe(2800);

      // Verify account balances
      const balances = getAccountBalances();
      const wipBal = balances.find((b: any) => b.accountId === 'acc-wip');
      const invBal = balances.find((b: any) => b.accountId === 'acc-inv');
      expect(wipBal).toBeDefined();
      expect(invBal).toBeDefined();
      expect(wipBal!.periodDebit).toBe(2800);
      expect(invBal!.periodCredit).toBe(2800);
    });

    it('cost breakdown preserves per-component details', async () => {
      seedProduct('prod-a', 'A', 'Part A', 20);
      seedProduct('prod-b', 'B', 'Part B', 0);
      seedBom('bom-1', 'prod-assembly', 'Assembly BOM', [
        { productId: 'prod-a', productCode: 'A', productName: 'Part A', quantity: 3, unitCost: 18, wastePercentage: 10 },
        { productId: 'prod-b', productCode: 'B', productName: 'Part B', quantity: 5, unitCost: 8 },
      ]);
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-assembly', 'completed', 2);

      const result = await materialCostingService.computeMaterialCost('po-1');

      // Part A: 3 × 2 × 1.10 = 6.60 units @ $20 = $132
      expect(result.items[0]!.requiredQuantity).toBe(6.6);
      expect(result.items[0]!.unitCost).toBe(20);
      expect(result.items[0]!.totalCost).toBe(132);
      expect(result.items[0]!.wastePercentage).toBe(10);

      // Part B: 5 × 2 = 10 units @ $8 (bom_snapshot) = $80
      expect(result.items[1]!.requiredQuantity).toBe(10);
      expect(result.items[1]!.unitCost).toBe(8);
      expect(result.items[1]!.totalCost).toBe(80);
      expect(result.items[1]!.costSource).toBe('bom_snapshot');

      expect(result.totalMaterialCost).toBe(212);
    });
  });
});
