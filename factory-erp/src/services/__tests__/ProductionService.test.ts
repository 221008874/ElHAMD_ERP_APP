import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { AccountingPostingError } from '../../types/errors';
import { Permissions } from '../../constants/permissions';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['inventory:write', 'inventory:transfer', 'procurement:write', 'procurement:approve', 'production:write', 'production:approve', 'sales:write'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];
  let cursorStack: unknown[] = [];

  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    for (const c of activeConstraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === 'in') {
        const arr = c.value as unknown[];
        if (!arr.includes(docVal[c.field])) return false;
      } else if (c.op === '>=') {
        const dv = docVal[c.field];
        if (typeof dv === 'number' && typeof c.value === 'number' && dv < c.value) return false;
        // WI-4: string prefix ranges (lexicographic, like Firestore).
        if (typeof dv === 'string' && typeof c.value === 'string' && dv < c.value) return false;
      } else if (c.op === '<=') {
        const dv = docVal[c.field];
        if (typeof dv === 'number' && typeof c.value === 'number' && dv > c.value) return false;
        if (typeof dv === 'string' && typeof c.value === 'string' && dv > c.value) return false;
      }
    }
    return true;
  }

  // Shared by getDocs and getCountFromServer (aggregation API used by
  // BaseService.count) so both exercise the same filtering logic.
  const runDocsQuery = vi.fn(async (q: unknown) => {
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
    if (cursorStack.length > 0) {
      const cursorIdx = entries.findIndex(([, v]) => v === cursorStack[cursorStack.length - 1]);
      if (cursorIdx >= 0) entries = entries.slice(cursorIdx + 1);
    }
    return {
      docs: entries.map(([id, d]) => ({
        id,
        data: () => {
          const { id: _id, ...rest } = d;
          return rest;
        },
      })),
      size: entries.length,
    };
  });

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
      if (third === undefined) {
        return { col: second };
      }
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const colData = mockStore.data[ref.col];
      const docData = colData?.[ref.id];
      if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
    }),
    getDocs: runDocsQuery,
    getCountFromServer: vi.fn(async (q: unknown) => {
      const snap = await runDocsQuery(q);
      return { data: () => ({ count: snap.size }) };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      const entry = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = entry;
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      mockStore.calls.push(`updateDoc(${ref.col}, ${ref.id})`);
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
      const parsedConstraints: { field: string; op: string; value: unknown }[] = [];
      cursorStack = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as Record<string, unknown>) && 'op' in (c as Record<string, unknown>)) {
          parsedConstraints.push(c as { field: string; op: string; value: unknown });
        }
        if (c && typeof c === 'object' && '_cursor' in (c as Record<string, unknown>)) {
          cursorStack.push((c as Record<string, unknown>)._cursor);
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsedConstraints };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn((_field: string, _dir?: string) => ({})),
    limit: vi.fn((_n: number) => ({})),
    startAfter: vi.fn((_cursor: unknown) => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })),
    },
    runTransaction: vi.fn(async (_db: unknown, callback: (txn: { get: Function; set: Function; update: Function; delete: Function }) => Promise<unknown>) => {
      let hasWritten = false;
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          if (hasWritten) throw new Error(`transaction read-after-write: ${ref.col}/${ref.id}`);
          const colData = mockStore.data[ref.col];
          const docData = colData?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          hasWritten = true;
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          hasWritten = true;
          if (mockStore.data[ref.col]?.[ref.id]) {
            mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
          }
        },
        delete: (ref: { col: string; id: string }) => {
          hasWritten = true;
          delete mockStore.data[ref.col]?.[ref.id];
        },
      };
      return callback(txn);
    }),
    serverTimestamp: vi.fn(() => mockTimestamp),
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
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AccountingService', () => ({
  accountingSettingsService: {
    getSettings: vi.fn().mockResolvedValue({
      id: 'default',
      currency: 'SAR',
      autoPostEnabled: true,
      defaultInventoryAccountId: 'acc-inv',
      defaultPayablesAccountId: 'acc-ap',
      defaultReceivablesAccountId: 'acc-ar',
      defaultRevenueAccountId: 'acc-rev',
      defaultCostOfGoodsSoldAccountId: 'acc-cogs',
      defaultCashAccountId: 'acc-cash',
      defaultBankAccountId: 'acc-bank',
      defaultWorkInProgressAccountId: 'acc-wip',
      defaultLaborClearingAccountId: 'acc-labor',
      defaultManufacturingOverheadAccountId: 'acc-oh',
      defaultFinishedGoodsAccountId: 'acc-fg',
      defaultProductionVarianceAccountId: 'acc-var',
      defaultVatReceivableAccountId: 'acc-vat-in',
      defaultVatPayableAccountId: 'acc-vat-out',
      defaultDepreciationExpenseAccountId: 'acc-dep-exp',
      defaultAccumulatedDepreciationAccountId: 'acc-accum-dep',
      defaultDisposalGainLossAccountId: 'acc-disposal',
    }),
  },
  accountingService: {
    getById: vi.fn(async (id: string) => {
      const accounts: Record<string, any> = {
        'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inventory', isGroup: false, allowPosting: true, isActive: true },
        'acc-ap': { id: 'acc-ap', code: '2110', name: 'Accounts Payable', isGroup: false, allowPosting: true, isActive: true },
        'acc-ar': { id: 'acc-ar', code: '1130', name: 'Receivables', isGroup: false, allowPosting: true, isActive: true },
        'acc-rev': { id: 'acc-rev', code: '4100', name: 'Revenue', isGroup: false, allowPosting: true, isActive: true },
        'acc-cogs': { id: 'acc-cogs', code: '5100', name: 'COGS', isGroup: false, allowPosting: true, isActive: true },
        'acc-cash': { id: 'acc-cash', code: '1110', name: 'Cash', isGroup: false, allowPosting: true, isActive: true },
        'acc-bank': { id: 'acc-bank', code: '1120', name: 'Bank', isGroup: false, allowPosting: true, isActive: true },
        'acc-wip': { id: 'acc-wip', code: '1145', name: 'WIP', isGroup: false, allowPosting: true, isActive: true },
        'acc-labor': { id: 'acc-labor', code: '5500', name: 'Labor Clearing', isGroup: false, allowPosting: true, isActive: true },
        'acc-oh': { id: 'acc-oh', code: '5500', name: 'Manufacturing Overhead', isGroup: false, allowPosting: true, isActive: true },
        'acc-fg': { id: 'acc-fg', code: '1150', name: 'Finished Goods', isGroup: false, allowPosting: true, isActive: true },
        'acc-var': { id: 'acc-var', code: '5600', name: 'Production Variance', isGroup: false, allowPosting: true, isActive: true },
        'acc-vat-in': { id: 'acc-vat-in', code: '1160', name: 'VAT Receivable', isGroup: false, allowPosting: true, isActive: true },
        'acc-vat-out': { id: 'acc-vat-out', code: '2130', name: 'VAT Payable', isGroup: false, allowPosting: true, isActive: true },
        'acc-dep-exp': { id: 'acc-dep-exp', code: '5800', name: 'Depreciation Expense', isGroup: false, allowPosting: true, isActive: true },
        'acc-accum-dep': { id: 'acc-accum-dep', code: '1291', name: 'Accum Depreciation', isGroup: false, allowPosting: true, isActive: true },
        'acc-disposal': { id: 'acc-disposal', code: '5900', name: 'Disposal Gain/Loss', isGroup: false, allowPosting: true, isActive: true },
        'acc-test-1': { id: 'acc-test-1', code: '1000', name: 'Test Account 1', isGroup: false, allowPosting: true, isActive: true },
        'acc-test-2': { id: 'acc-test-2', code: '2000', name: 'Test Account 2', isGroup: false, allowPosting: true, isActive: true },
      };
      return accounts[id] || null;
    }),
  },
}));

vi.mock('../FiscalPeriodService', () => ({
  fiscalPeriodService: {
    requireOpenPeriod: vi.fn(async () => ({ id: 'fp-1', status: 'open' })),
    requireOpenPeriodInTxn: vi.fn(async () => ({ id: 'fp-1', status: 'open' })),
    getOpenPeriodForDate: vi.fn(async () => ({ id: 'fp-1', status: 'open' })),
  },
}));

vi.mock('../AccountingEventHandler', () => ({
  accountingEventHandler: {
    resolveEntry: vi.fn(async (event: any) => {
      // For validation gate: always return resolved lines to verify accounts are configured
      // The actual emit() handles zero-cost cases by not calling emit when amount is 0
      return {
        lines: [
          { accountId: 'acc-test-1', accountCode: '1000', accountName: 'Test Account 1', debit: event.data.amount || 0, credit: 0 },
          { accountId: 'acc-test-2', accountCode: '2000', accountName: 'Test Account 2', debit: 0, credit: event.data.amount || 0 },
        ],
        currency: 'SAR',
      };
    }),
    emit: vi.fn(async () => 'je-test-1'),
  },
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { AuthorizationService } = await import('../AuthorizationService');
const { ProductionService } = await import('../ProductionService');
const { productionStageService, computeStageTimeVariance } = await import('../ProductionStageService');
const { routingService } = await import('../RoutingService');
const { accountingEventHandler } = await import('../AccountingEventHandler');
const { materialCostingService } = await import('../MaterialCostingService');
const { laborCostingService } = await import('../LaborCostingService');
const { productionVarianceService } = await import('../ProductionVarianceService');

function seedStockLevel(productId: string, warehouseId: string, quantity: number, opts?: { productName?: string; productCode?: string; reservedQuantity?: number }) {
  const col = COLLECTIONS.STOCK_LEVELS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  // The DETERMINISTIC id `InventoryTransactionService.stockLevelId` builds, not a
  // synthetic one. Production resolves a level by trying that id first, so a
  // synthetic id only worked via the query fallback — which returns an arbitrary
  // match once a product has more than one level in a warehouse. Using the real
  // id means a second seed REPLACES the first instead of shadowing it, so a test
  // can lay down a default and then override it with the quantity it means.
  const id = `${productId}_${warehouseId}`;
  const reservedQuantity = opts?.reservedQuantity ?? Number(mockStore.data[col][id]?.reservedQuantity ?? 0);
  mockStore.data[col][id] = {
    id,
    productId,
    warehouseId,
    productName: opts?.productName ?? 'Test Material',
    productCode: opts?.productCode ?? 'TM-001',
    quantity,
    reservedQuantity,
    availableQuantity: quantity - reservedQuantity,
    quarantinedQuantity: 0,
    blockedQuantity: 0,
    minimumStockLevel: 5,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
  return mockStore.data[col][id];
}

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

/**
 * Writes an ACTIVE BOM straight into the store (pre-existing fixture, not the code under test).
 *
 * It carries ONE priced component line rather than an empty `items: []`. A BOM with
 * no component lines is not a recipe — `createProductionOrder` now validates the
 * BOM it freezes onto the order (an unpriced basis would produce an order that can
 * never complete), and `normalizeBomItems` refuses an empty list. The old empty
 * fixture was an artefact of a time when order creation never looked at the BOM's
 * contents at all.
 *
 * `unitCost: 0` keeps these order-lifecycle tests cost-neutral: they assert status
 * transitions and stage wiring, not material figures, and a zero-cost line means the
 * fixture cannot accidentally skew an assertion that does sum a cost.
 */
/**
 * A2-iii′: seed the product master for every component these fixtures consume.
 *
 * `ProductionService.completeProduction` refuses completion when a BOM line's
 * `unit` cannot be shown to match the unit its component is STOCKED in, which it
 * reads from the component's product master. Every component below is stocked in
 * 'pcs' and every BOM line above declares `unit: 'pcs'`, so the guard is
 * satisfied and these tests exercise their own subject rather than the guard.
 *
 * Called from every `beforeEach` because each one resets `mockStore.data`.
 */
function seedComponentStockUnits() {
  const pcol = COLLECTIONS.PRODUCTS;
  if (!mockStore.data[pcol]) mockStore.data[pcol] = {};
  mockStore.data[pcol]!['prod-raw-1'] = {
    id: 'prod-raw-1', code: 'RMA-001', name: 'Raw Material A', unit: 'pcs',
    unitPrice: 0, costPrice: 0, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  mockStore.data[pcol]!['prod-free'] = {
    id: 'prod-free', code: 'FREE-001', name: 'Free Part', unit: 'pcs',
    unitPrice: 0, costPrice: 0, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  mockStore.data[pcol]!['prod-paid'] = {
    id: 'prod-paid', code: 'PAID-001', name: 'Paid Part', unit: 'pcs',
    unitPrice: 10, costPrice: 5, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  // The FINISHED product every BOM/order fixture below targets: createBom /
  // createProductionOrder validate the product master before writing, so the
  // recipe's own product must exist too — not just its components.
  mockStore.data[pcol]!['prod-finished'] = {
    id: 'prod-finished', code: 'FG-001', name: 'Finished Widget', unit: 'pcs',
    unitPrice: 0, costPrice: 0, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };

  // A default stock level for each component, so `startProduction` has something
  // to take its material hold against. Generous on purpose: tests that care about
  // a specific balance call `seedStockLevel` afterwards, which REPLACES this
  // (the id is deterministic) rather than adding a second level.
  seedStockLevel('prod-raw-1', 'wh-1', 10_000, { productName: 'Raw Material A', productCode: 'RMA-001' });
  seedStockLevel('prod-free', 'wh-1', 10_000, { productName: 'Free Part', productCode: 'FREE-001' });
  seedStockLevel('prod-paid', 'wh-1', 10_000, { productName: 'Paid Part', productCode: 'PAID-001' });
}

function seedActiveBom(id: string, productId: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.BOMS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const items = [
    { productId: 'prod-raw-1', productCode: 'RMA-001', productName: 'Raw Material A', quantity: 1, unit: 'pcs', unitCost: 0, wastePercentage: 0 },
  ];
  seedComponentStockUnits();
  mockStore.data[col]![id] = {
    id,
    productId,
    name: 'Seeded BOM',
    version: '1.0',
    status: 'active',
    items,
    totalCost: 0,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
  };
  return mockStore.data[col]![id]!;
}

describe('ProductionService', () => {
  let service: any;

  /**
   * A production order may only be raised against an ACTIVE BOM that belongs to
   * the order's product (createProductionOrder guard), so order fixtures create
   * the BOM and promote it to active in one step.
   */
  const createActiveBom = async (data: Record<string, unknown>) => {
    const bom = await service.createBom(data);
    await service.activateBom(bom.id);
    return bom;
  };

  beforeEach(() => {
mockStore.data = {};
          seedComponentStockUnits();
          mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new ProductionService();
  });

  describe('createBom', () => {
    it('preserves mixed units, declared costs, waste and sub-gram quantities', () => {
      const item = { productId: 'prod-raw-1', productName: 'Raw', productCode: 'RM', unit: 'kg', quantity: 0.0018, unitCost: 5 };
      expect(ProductionService.normalizeBomItems([
        item, { ...item }, { ...item, unit: 'g', quantity: 500 },
        { ...item, unitCost: 7 }, { ...item, wastePercentage: 10 },
      ])).toEqual([
        { ...item, quantity: 0.0036 }, { ...item, unit: 'g', quantity: 500 },
        { ...item, unitCost: 7 }, { ...item, wastePercentage: 10 },
      ]);
    });

    it('should create a BOM in draft status with atomic audit', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{
          productId: 'prod-raw-1',
          productName: 'Raw Material A',
          productCode: 'RMA-001',
          quantity: 2,
          unit: 'pcs',
          // This line previously carried NO unitCost and the BOM was created
          // anyway. `normalizeBomItems` conflated "absent" with "0" via
          // `item.unitCost ?? 0`, so an absent cost passed validation — and then
          // `bomTotalCost` read the RAW field and persisted `totalCost: NaN`.
          // The fixture now states a real cost; the absent-cost case is asserted
          // to be REFUSED in ProductionCreationGuards.test.ts.
          unitCost: 5,
          wastePercentage: 10,
        }],
      });

      expect(bom.status).toBe('draft');
      expect(bom.productId).toBe('prod-finished');
      // 2 × 5 × 1.1 = 11 — a real, finite total.
      expect(bom.totalCost).toBe(11);

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('create');
    });
  });

  describe('createProductionOrder', () => {
    it('should create a production order in pending status with atomic audit', async () => {
      seedActiveBom('bom-1', 'prod-finished');
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        startDate: new Date('2026-06-22'),
        createdBy: 'user-1',
      });

      expect(order.status).toBe('pending');
      expect(order.orderNumber).toMatch(/^PO-/);
      expect(order.producedQuantity).toBe(0);

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('create');
    });

    it('should persist the optional warehouseId when provided', async () => {
      seedActiveBom('bom-1', 'prod-finished');
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 5,
        warehouseId: 'wh-1',
        createdBy: 'user-1',
      });

      expect(order.warehouseId).toBe('wh-1');
      const stored = Object.values(mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] ?? {});
      const storedOrder = stored.find((d) => (d as Record<string, unknown>).warehouseId === 'wh-1');
      expect(storedOrder).toBeDefined();
      expect((storedOrder as Record<string, unknown>).status).toBe('pending');
    });

    it('should omit warehouseId when not provided (create flow unchanged)', async () => {
      seedActiveBom('bom-1', 'prod-finished');
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 5,
        createdBy: 'user-1',
      });

      expect(order.warehouseId).toBeUndefined();
    });
  });

  describe('approveProductionOrder', () => {
    it('should approve a pending production order with self-approval guard', async () => {
      seedActiveBom('bom-1', 'prod-finished');
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);

      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('approved');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'APPROVED')).toBeTruthy();
    });

    it('should reject self-approval', async () => {
      seedActiveBom('bom-1', 'prod-finished');
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      await expect(service.approveProductionOrder(order.id))
        .rejects.toThrow('Cannot approve your own production order');
    });
  });

  describe('startProduction', () => {
    it('should start an approved production order', async () => {
      seedActiveBom('bom-1', 'prod-finished');
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);

      await service.startProduction(order.id);
      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('processing');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'STARTED')).toBeTruthy();
    });
  });

  describe('completeProduction', () => {
    it('should complete production: consume materials, produce finished goods, create movements, atomic audit', async () => {
      const bom = await createActiveBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{
          productId: 'prod-raw-1',
          productName: 'Raw Material A',
          productCode: 'RMA-001',
          quantity: 2,
          unit: 'pcs',
          unitCost: 0,
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 5,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-raw-1', 'wh-1', 50, { productName: 'Raw Material A', productCode: 'RMA-001' });

      await service.completeProduction(order.id, 5, 'wh-1');

      expect(AuthorizationService.requireAllPermissions).toHaveBeenCalledWith([
        Permissions.PRODUCTION_WRITE,
        Permissions.INVENTORY_WRITE,
        Permissions.ACCOUNTING_WRITE,
        Permissions.ACCOUNTING_POST,
      ]);

      const updatedOrder = await service.productionOrders.getById(order.id);
      expect(updatedOrder!.status).toBe('completed');
      expect(updatedOrder!.producedQuantity).toBe(5);

      const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] || {});
      const materialLevel = levels.find((l: any) => l.productId === 'prod-raw-1');
      expect(materialLevel).toBeDefined();
      expect((materialLevel as any).quantity).toBe(40);
      expect((materialLevel as any).availableQuantity).toBe(40);

      const finishedLevel = levels.find((l: any) => l.productId === 'prod-finished');
      expect(finishedLevel).toBeDefined();
      expect((finishedLevel as any).quantity).toBe(5);
      expect((finishedLevel as any).availableQuantity).toBe(5);

      const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] || {});
      expect(movements).toHaveLength(2);
    const outMov = movements.find((m: any) => m.movementType === 'out');
    expect(outMov).toBeDefined();
    // Signed by movement type: consuming 10 components moved stock by -10, so
    // the ledger row must say -10 (it used to record the raw +10, rendering a
    // green "+10" for an issue).
    expect((outMov as any).quantity).toBe(-10);
      const inMov = movements.find((m: any) => m.movementType === 'in');
      expect(inMov).toBeDefined();
      expect((inMov as any).quantity).toBe(5);

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'PRODUCTION_COMPLETED')).toBeTruthy();
    });

    it('aggregates duplicate BOM lines before consuming material', async () => {
      const bom = await createActiveBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [
          { productId: 'prod-raw-1', productName: 'Raw Material A', productCode: 'RMA-001', quantity: 1, unit: 'pcs', unitCost: 0, wastePercentage: 0 },
          { productId: 'prod-raw-1', productName: 'Raw Material A', productCode: 'RMA-001', quantity: 1, unit: 'pcs', unitCost: 0, wastePercentage: 0 },
        ],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 1,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-raw-1', 'wh-1', 10, { productName: 'Raw Material A', productCode: 'RMA-001' });

      await service.completeProduction(order.id, 1, 'wh-1');

      const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] ?? {});
      expect((levels.find((level: any) => level.productId === 'prod-raw-1') as any).quantity).toBe(8);
      expect((levels.find((level: any) => level.productId === 'prod-finished') as any).quantity).toBe(1);
    });
    it('should reject if insufficient stock', async () => {
      const bom = await createActiveBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{
          productId: 'prod-raw-1',
          productName: 'Raw Material A',
          productCode: 'RMA-001',
          quantity: 10,
          unit: 'pcs',
          unitCost: 0,
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 2,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-raw-1', 'wh-1', 5, { productName: 'Raw Material A', productCode: 'RMA-001' });

      await expect(service.completeProduction(order.id, 2, 'wh-1'))
        .rejects.toThrow(/Insufficient available stock/);
    });

    it('should complete with zero production cost: physical receipt YES, JE NO', async () => {
      // Seed accounting settings so the accounting block runs
      mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
        default: {
          id: 'default', currency: 'SAR', autoPostEnabled: true,
          fiscalYearStartMonth: 1, createdAt: mockTimestamp, updatedAt: mockTimestamp,
          defaultWorkInProgressAccountId: 'acc-wip',
          defaultFinishedGoodsAccountId: 'acc-fg',
        },
      };
      mockStore.data[COLLECTIONS.ACCOUNTS] = {
        'acc-wip': { id: 'acc-wip', code: '1145', name: 'WIP', isActive: true, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
        'acc-fg': { id: 'acc-fg', code: '1150', name: 'FG', isActive: true, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      };

      // BOM with zero-cost item (unitCost=0, no product costPrice)
      const bom = await createActiveBom({
        productId: 'prod-finished',
        name: 'Zero Cost Widget',
        version: '1.0',
        items: [{
          productId: 'prod-free',
          productName: 'Free Part',
          productCode: 'FP-001',
          quantity: 1,
          unit: 'pcs',
          unitCost: 0,
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      // No routing → labor=0, overhead=0
      seedStockLevel('prod-free', 'wh-1', 100, { productName: 'Free Part', productCode: 'FP-001' });

      await service.completeProduction(order.id, 10, 'wh-1');

      // Physical completion: YES
      const updatedOrder = await service.productionOrders.getById(order.id);
      expect(updatedOrder!.status).toBe('completed');
      expect(updatedOrder!.producedQuantity).toBe(10);

      // FG stock increased
      const finishedLevel = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] || {})
        .find((l: any) => l.productId === 'prod-finished');
      expect(finishedLevel).toBeDefined();
      expect((finishedLevel as any).quantity).toBe(10);

      // Cost tracking: all zero
      expect(updatedOrder!.totalMaterialCost).toBe(0);
      expect(updatedOrder!.totalLaborCost).toBe(0);
      expect(updatedOrder!.totalOverheadCost).toBe(0);
      expect(updatedOrder!.totalProductionCost).toBe(0);
      expect(updatedOrder!.unitCost).toBe(0);

      // Accounting JE: NO completion entry
      expect(updatedOrder!.completionEntryId).toBeUndefined();
    });

    it('should store unitCost when production cost is non-zero', async () => {
      mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
        default: {
          id: 'default', currency: 'SAR', autoPostEnabled: true,
          fiscalYearStartMonth: 1, createdAt: mockTimestamp, updatedAt: mockTimestamp,
          defaultWorkInProgressAccountId: 'acc-wip',
          defaultFinishedGoodsAccountId: 'acc-fg',
          defaultInventoryAccountId: 'acc-inv',
        },
      };
      mockStore.data[COLLECTIONS.ACCOUNTS] = {
        'acc-wip': { id: 'acc-wip', code: '1145', name: 'WIP', isActive: true, allowPosting: true, isGroup: false, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
        'acc-fg': { id: 'acc-fg', code: '1150', name: 'FG', isActive: true, allowPosting: true, isGroup: false, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
        'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', isActive: true, allowPosting: true, isGroup: false, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      };
      mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
        'fp-2026': {
          id: 'fp-2026', periodNumber: 'FP-2026', name: 'FY 2026',
          startDate: { toDate: () => new Date('2026-01-01'), valueOf: () => new Date('2026-01-01').getTime() },
          endDate: { toDate: () => new Date('2026-12-31'), valueOf: () => new Date('2026-12-31').getTime() },
          granularity: 'yearly', status: 'open',
          createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
      };

      const bom = await createActiveBom({
        productId: 'prod-finished',
        name: 'Costed Widget',
        version: '1.0',
        items: [{
          productId: 'prod-paid',
          productName: 'Paid Part',
          productCode: 'PP-001',
          quantity: 2,
          unit: 'pcs',
          unitCost: 25,
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 20,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-paid', 'wh-1', 100, { productName: 'Paid Part', productCode: 'PP-001' });

      await service.completeProduction(order.id, 20, 'wh-1');

      const updatedOrder = await service.productionOrders.getById(order.id);

      // material: 40 units × 25 = 1000
      expect(updatedOrder!.totalMaterialCost).toBe(1000);
      expect(updatedOrder!.totalLaborCost).toBe(0);
      expect(updatedOrder!.totalOverheadCost).toBe(0);
      expect(updatedOrder!.totalProductionCost).toBe(1000);
      expect(updatedOrder!.unitCost).toBe(50); // 1000 / 20

      // FG JE should be created (non-zero)
      expect(updatedOrder!.completionEntryId).toBeDefined();
    });
  });

  describe('activateBom', () => {
    it('should activate a draft BOM', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{ productId: 'prod-raw-1', productName: 'Raw Material A', productCode: 'RMA-001', quantity: 1, unit: 'pcs', unitCost: 0 }],
      });

      await service.activateBom(bom.id);
      const updated = await service.boms.getById(bom.id);
      expect(updated!.status).toBe('active');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'ACTIVATED')).toBeTruthy();
    });
  });

  describe('archiveBom', () => {
    it('should archive an active BOM', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{ productId: 'prod-raw-1', productName: 'Raw Material A', productCode: 'RMA-001', quantity: 1, unit: 'pcs', unitCost: 0 }],
      });
      await service.activateBom(bom.id);

      await service.archiveBom(bom.id);
      const updated = await service.boms.getById(bom.id);
      expect(updated!.status).toBe('archived');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'ARCHIVED')).toBeTruthy();
    });

    it('moves the activation claim with an active BOM whose plant changes, so the old key is never orphaned', async () => {
      // The "one active BOM per product/plant/window" invariant is enforced
      // through the claim document keyed by product+PLANT. Editing the plant of an
      // active BOM without moving the claim used to orphan the old claim: archive
      // looked the claim up by the NEW plant, found nothing, and left the stale
      // entry behind — after which every future activation for that product+plant
      // failed with "already has an active BOM" and could never be cleared.
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{ productId: 'prod-raw-1', productName: 'Raw Material A', productCode: 'RMA-001', quantity: 1, unit: 'pcs', unitCost: 0 }],
      });
      await service.activateBom(bom.id);

      const claimDocs = () => mockStore.data[COLLECTIONS.BOM_ACTIVATION_CLAIMS] ?? {};
      expect(Object.keys(claimDocs())).toHaveLength(1);

      await service.updateBom(bom.id, { items: bom.items, plantId: 'wh-2' });

      // The old key is RELEASED (its entry removed), not left holding a stale
      // claim; the new key holds exactly this BOM.
      const claims = claimDocs() as Record<string, { plantId: string | null; claims: Array<{ bomId: string }> }>;
      expect(claims['prod-finished__global']!.claims).toEqual([]);
      expect(claims['prod-finished__wh-2']!.plantId).toBe('wh-2');
      expect(claims['prod-finished__wh-2']!.claims.map((c) => c.bomId)).toEqual([bom.id]);

      // And archiving now succeeds, releasing the claim it actually sits under.
      await service.archiveBom(bom.id);
      expect((await service.boms.getById(bom.id))!.status).toBe('archived');
      const after = claimDocs() as Record<string, { claims: Array<{ bomId: string }> }>;
      expect(Object.values(after).flatMap((d) => d.claims)).toEqual([]);
    });

    it('refuses to move an active BOM onto a window another active BOM already covers', async () => {
      const first = await service.createBom({
        productId: 'prod-finished',
        name: 'First Recipe',
        version: '1.0',
        items: [{ productId: 'prod-raw-1', productName: 'Raw Material A', productCode: 'RMA-001', quantity: 1, unit: 'pcs', unitCost: 0 }],
      });
      await service.activateBom(first.id);
      await service.archiveBom(first.id);

      const second = await service.createBom({
        productId: 'prod-finished',
        name: 'Second Recipe',
        version: '2.0',
        items: [{ productId: 'prod-raw-1', productName: 'Raw Material A', productCode: 'RMA-001', quantity: 2, unit: 'pcs', unitCost: 0 }],
      });
      await service.activateBom(second.id);

      // Widening `second` (already open-ended) is harmless, but planting it on a
      // different plant while another active BOM holds an unbounded window there
      // must be refused — the same overlap test `activateBom` applies.
      const other = await service.createBom({
        productId: 'prod-finished',
        name: 'Other Plant Recipe',
        version: '1.0',
        plantId: 'wh-2',
        items: [{ productId: 'prod-raw-1', productName: 'Raw Material A', productCode: 'RMA-001', quantity: 1, unit: 'pcs', unitCost: 0 }],
      });
      await service.activateBom(other.id);

      await expect(service.updateBom(second.id, { items: second.items, plantId: 'wh-2' }))
        .rejects.toThrow(/already has an active BOM covering that plant\/window/);

      // Refused means unchanged: the BOM kept its plant and the claim did not move.
      expect((await service.boms.getById(second.id))!.plantId).toBeFalsy();
    });

    it('G07: should block archiving when open orders reference the BOM (nothing committed)', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{ productId: 'prod-raw-1', productName: 'Raw Material A', productCode: 'RMA-001', quantity: 1, unit: 'pcs', unitCost: 0 }],
      });
      await service.activateBom(bom.id);

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      await expect(service.archiveBom(bom.id)).rejects.toThrow(/Cannot archive BOM "Widget Assembly"/);
      await expect(service.archiveBom(bom.id)).rejects.toThrow(/1 open production order/);
      await expect(service.archiveBom(bom.id)).rejects.toThrow(order.orderNumber);

      // Nothing committed: BOM still active, no ARCHIVED audit, order untouched.
      const updated = await service.boms.getById(bom.id);
      expect(updated!.status).toBe('active');
      expect(getAuditLogs().some((a) => a.action === 'ARCHIVED')).toBe(false);
      const stillOpen = await service.productionOrders.getById(order.id);
      expect(stillOpen!.status).toBe('pending');
    });

    it('G07: should archive when only terminal (cancelled) orders reference the BOM', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{ productId: 'prod-raw-1', productName: 'Raw Material A', productCode: 'RMA-001', quantity: 1, unit: 'pcs', unitCost: 0 }],
      });
      await service.activateBom(bom.id);

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });
      await service.cancelProductionOrder(order.id);

      await service.archiveBom(bom.id);
      const updated = await service.boms.getById(bom.id);
      expect(updated!.status).toBe('archived');
    });
  });

  describe('cancelProductionOrder', () => {
    it('should cancel a pending production order', async () => {
      seedActiveBom('bom-1', 'prod-finished');
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      await service.cancelProductionOrder(order.id);
      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('cancelled');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'CANCELLED')).toBeTruthy();
    });
  });

  describe('production stage wiring', () => {
    async function seedActiveRouting() {
      const routing = await routingService.createRouting({
        productId: 'prod-finished',
        name: 'Widget Routing',
        version: '1.0',
        steps: [
          { stepNumber: 1, name: 'Cutting', workCenterId: 'wc-1', workCenterName: 'Cutting Dept', setupTimeMinutes: 5, runTimeMinutes: 2, quantityPerStep: 1 },
          { stepNumber: 2, name: 'Assembly', workCenterId: 'wc-2', workCenterName: 'Assembly Dept', setupTimeMinutes: 5, runTimeMinutes: 3, quantityPerStep: 1 },
        ],
      });
      await routingService.activateRouting(routing.id);
      return routing;
    }

    it('should create stages from the active routing when creating an order', async () => {
      const routing = await seedActiveRouting();

      seedActiveBom('bom-1', 'prod-finished');

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      expect(order.routingId).toBe(routing.id);

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages).toHaveLength(2);
      expect(stages[0]!.stepNumber).toBe(1);
      expect(stages[0]!.name).toBe('Cutting');
      expect(stages[0]!.status).toBe('pending');
      expect(stages[1]!.workCenterId).toBe('wc-2');
    });

    it('should start the first pending stage when production starts', async () => {
      await seedActiveRouting();

      seedActiveBom('bom-1', 'prod-finished');

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages[0]!.status).toBe('in_progress');
      expect(stages[1]!.status).toBe('pending');
    });

    it('completes the running stage and skips the routing steps never reached', async () => {
      const bom = await createActiveBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{ productId: 'prod-raw-1', productName: 'Raw Material A', productCode: 'RMA-001', quantity: 1, unit: 'pcs', unitCost: 0 }],
      });
      await seedActiveRouting();

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 5,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      // startProduction opens only the FIRST routing step; steps 2..N stay
      // pending because nothing in the app advances them per-step.
      await service.startProduction(order.id);

      seedStockLevel('prod-raw-1', 'wh-1', 50, { productName: 'Raw Material A', productCode: 'RMA-001' });
      seedStockLevel('prod-finished', 'wh-1', 5, { productName: 'Finished', productCode: 'FIN-001' });

      await service.completeProduction(order.id, 5, 'wh-1');

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages).toHaveLength(2);
      // The running stage absorbed the output.
      expect(stages[0]!.status).toBe('completed');
      expect(stages[0]!.quantityCompleted).toBe(5);
      // The step that was never started is recorded as SKIPPED, not completed.
      // firestore.rules refuses `pending` -> `completed` on purpose (a stage
      // must be started before it can be reported done), and the previous
      // code marked every open stage completed, which the server denied
      // outright -- so no order with a multi-step routing could ever be
      // completed -- while also crediting unreached steps with the produced
      // quantity. Only the running stage is credited now.
      expect(stages[1]!.status).toBe('skipped');
      expect(stages[1]!.quantityCompleted).toBe(0);
    });

    it('should skip open stages when the order is cancelled', async () => {
      await seedActiveRouting();

      seedActiveBom('bom-1', 'prod-finished');

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      await service.cancelProductionOrder(order.id);

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages).toHaveLength(2);
      expect(stages.every((s) => s.status === 'skipped')).toBe(true);
    });
  });

  describe('G08 planned-time snapshot', () => {
    async function seedRoutingAndOrder() {
      // Work centres must exist for `computeLaborCost` to resolve a rate; without
      // one it skips the stage and the result is an empty breakdown.
      mockStore.data[COLLECTIONS.WORK_CENTERS] = {
        'wc-1': {
          id: 'wc-1', name: 'Cutting', code: 'WC-1', costPerHour: 120, overheadRate: 60,
          isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
        'wc-2': {
          id: 'wc-2', name: 'Assembly', code: 'WC-2', costPerHour: 120, overheadRate: 60,
          isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
      };
      const routing = await routingService.createRouting({
        productId: 'prod-finished',
        name: 'Widget Routing',
        version: '1.0',
        steps: [
          { stepNumber: 1, name: 'Cutting', workCenterId: 'wc-1', workCenterName: 'Cutting Dept', setupTimeMinutes: 5, runTimeMinutes: 2, quantityPerStep: 1 },
          { stepNumber: 2, name: 'Assembly', workCenterId: 'wc-2', workCenterName: 'Assembly Dept', setupTimeMinutes: 5, runTimeMinutes: 3, quantityPerStep: 1 },
        ],
      });
      await routingService.activateRouting(routing.id);
      seedActiveBom('bom-1', 'prod-finished');
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });
      return { routing, order };
    }

    it('should snapshot planned setup/run minutes onto stages at creation', async () => {
      const { order } = await seedRoutingAndOrder();

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages).toHaveLength(2);
      expect(stages[0]).toMatchObject({ plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 2 });
      expect(stages[1]).toMatchObject({ plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 3 });
    });

    it('should leave existing stages unchanged when the routing is edited after start', async () => {
      const { routing, order } = await seedRoutingAndOrder();

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      await routingService.updateRouting(routing.id, {
        steps: [
          { stepNumber: 1, name: 'Cutting', workCenterId: 'wc-1', setupTimeMinutes: 99, runTimeMinutes: 99, quantityPerStep: 1 },
          { stepNumber: 2, name: 'Assembly', workCenterId: 'wc-2', setupTimeMinutes: 99, runTimeMinutes: 99, quantityPerStep: 1 },
        ],
      });

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages[0]).toMatchObject({ plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 2 });
      expect(stages[1]).toMatchObject({ plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 3 });
      const updatedRouting = await routingService.getById(routing.id);
      expect(updatedRouting!.steps[0]).toMatchObject({ setupTimeMinutes: 99, runTimeMinutes: 99 });
    });

    it('keeps an in-flight order costing on the frozen snapshot after the routing is edited', async () => {
      // The stronger half of G08: the stage document is not clobbered (the test
      // above), AND the costing services actually READ the frozen copy.
      //
      // Before this, `computeLaborCost` / `computeOverheadCost` re-read the LIVE
      // routing, so the 99-minute steps written here silently re-priced an order
      // that had already been approved against a 5-minute step — the operator had
      // seen and approved a standard cost for a different recipe.
      const { routing, order } = await seedRoutingAndOrder();

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      await routingService.updateRouting(routing.id, {
        steps: [
          { stepNumber: 1, name: 'Cutting', workCenterId: 'wc-1', setupTimeMinutes: 99, runTimeMinutes: 99, quantityPerStep: 1 },
          { stepNumber: 2, name: 'Assembly', workCenterId: 'wc-2', setupTimeMinutes: 99, runTimeMinutes: 99, quantityPerStep: 1 },
        ],
      });

      const labor = await laborCostingService.computeLaborCost(order.id);
      // Step 1 is the only started stage, and it costs at the FROZEN 5+2 = 7
      // minutes → (7/60) × 120 = 14. The live routing's 198 minutes would be 396.
      expect(labor.stages).toHaveLength(1);
      expect(labor.stages[0]).toMatchObject({
        stepNumber: 1,
        totalTimeMinutes: 7,
        timeSource: 'routing_fallback',
        totalCost: 14,
      });
      expect(labor.totalLaborCost).toBe(14);
    });

    it('should compute variance as actual − planned, null when either side is missing', async () => {
      expect(computeStageTimeVariance({
        plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 10,
        actualSetupTimeMinutes: 7, actualRunTimeMinutes: 12,
      })).toBe(4); // (7+12) − (5+10)
      expect(computeStageTimeVariance({
        plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 10,
        actualSetupTimeMinutes: 3, actualRunTimeMinutes: 5,
      })).toBe(-7); // under planned
      expect(computeStageTimeVariance({
        plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 10,
        actualSetupTimeMinutes: 5, actualRunTimeMinutes: 10,
      })).toBe(0);
      // Pre-snapshot stage (no planned baseline) → null.
      expect(computeStageTimeVariance({ actualSetupTimeMinutes: 5, actualRunTimeMinutes: 10 })).toBeNull();
      // Actuals not yet recorded → null.
      expect(computeStageTimeVariance({ plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 10 })).toBeNull();
    });
  });

  // =============================================================================
  // Failure-injection tests for completeProduction F1-F5 atomic rollback
  // =============================================================================
  //
  // Architecture under test (ProductionService.completeProduction):
  //   Phase 1 (outside any txn): cost computation, then
  //   AccountingEventHandler.resolveEntry for each REQUIRED step —
  //     F1 MATERIAL_ISSUE          (always required)
  //     F2 LABOR_ABSORPTION        (required when order.routingId is set)
  //     F3 OVERHEAD_ABSORPTION     (required when order.routingId is set)
  //     F4 FINISHED_GOODS_RECEIPT  (required when totalProductionCost > 0)
  //     F5 PRODUCTION_VARIANCE     (required when expectedProductionCost != null
  //                                 and variance != 0)
  //   A failed resolution throws AccountingPostingError BEFORE the Firestore
  //   transaction starts, so NOTHING is committed.
  //   Phase 2 (single txn): raw consumption + FG receipt + movements + balance
  //   upserts + all F-JEs + order update + completion audit, atomically.
  //
  // Injection: resolveEntry throws for exactly one event type per test. Each
  // test then proves the six no-partial-state invariants:
  //   (1) order status/quantities/costs/links unchanged
  //   (2) raw-material stock unchanged
  //   (3) finished-goods stock unchanged
  //   (4) WIP/account balances unchanged
  //   (5) no partial production JEs remain
  //   (6) no partial completion audit remains (+ no movements)
  describe('completeProduction failure injection - atomic rollback verification', () => {
    function mockResolveSuccess() {
      vi.mocked(accountingEventHandler.resolveEntry).mockImplementation(async (event: any) => ({
        lines: [
          { accountId: 'acc-test-1', accountCode: '1000', accountName: 'Test Account 1', debit: event.data.amount || 0, credit: 0 },
          { accountId: 'acc-test-2', accountCode: '2000', accountName: 'Test Account 2', debit: 0, credit: event.data.amount || 0 },
        ],
        currency: 'SAR',
      }));
    }

    function mockResolveFailure(targetEventType: string, message: string) {
      vi.mocked(accountingEventHandler.resolveEntry).mockImplementation(async (event: any) => {
        if (event.eventType === targetEventType) {
          throw new AccountingPostingError(message, 'forced_failure');
        }
        return {
          lines: [
            { accountId: 'acc-test-1', accountCode: '1000', accountName: 'Test Account 1', debit: event.data.amount || 0, credit: 0 },
            { accountId: 'acc-test-2', accountCode: '2000', accountName: 'Test Account 2', debit: 0, credit: event.data.amount || 0 },
          ],
          currency: 'SAR',
        };
      });
    }

    const setupFullChainOrder = async () => {
      const bom = await createActiveBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{
          productId: 'prod-raw-1',
          productName: 'Raw Material A',
          productCode: 'RMA-001',
          quantity: 2,
          unit: 'pcs',
          unitCost: 25,
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 5,
        createdBy: 'user-1',
      });

      if (!mockStore.data[COLLECTIONS.PRODUCTION_ROUTINGS]) mockStore.data[COLLECTIONS.PRODUCTION_ROUTINGS] = {};
      mockStore.data[COLLECTIONS.PRODUCTION_ROUTINGS]!['routing-1'] = {
        id: 'routing-1', productId: 'prod-finished', name: 'Test Routing', version: '1.0',
        status: 'active',
        steps: [{ stepNumber: 1, name: 'Cut', workCenterId: 'wc-1', setupTimeMinutes: 30, runTimeMinutes: 30, quantityPerStep: 1 }],
        totalSetupTime: 30, totalRunTime: 30, totalLeadTime: 60,
        estimatedCostPerUnit: 0, createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };
      if (!mockStore.data[COLLECTIONS.WORK_CENTERS]) mockStore.data[COLLECTIONS.WORK_CENTERS] = {};
      mockStore.data[COLLECTIONS.WORK_CENTERS]!['wc-1'] = {
        id: 'wc-1', name: 'Cutting', code: 'WC-1', costPerHour: 120, overheadRate: 60,
        isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };
      if (!mockStore.data[COLLECTIONS.PRODUCTION_STAGES]) mockStore.data[COLLECTIONS.PRODUCTION_STAGES] = {};
      mockStore.data[COLLECTIONS.PRODUCTION_STAGES]!['stage-1'] = {
        id: 'stage-1', productionOrderId: order.id, orderNumber: order.orderNumber, routingId: 'routing-1',
        stepNumber: 1, name: 'Cut', workCenterId: 'wc-1', status: 'in_progress',
        quantityStarted: 0, quantityCompleted: 0, quantityScrapped: 0,
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };

      await service.productionOrders.update(order.id, {
        routingId: 'routing-1',
        expectedMaterialCost: 100,
        expectedLaborCost: 0,
        expectedOverheadCost: 0,
        expectedProductionCost: 100,
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-raw-1', 'wh-1', 50, { productName: 'Raw Material A', productCode: 'RMA-001' });
      seedStockLevel('prod-finished', 'wh-1', 0, { productName: 'Finished Widget', productCode: 'FIN-001' });

      return { order, bom };
    };

    async function snapshotCompletionState(orderId: string) {
      const order = await service.productionOrders.getById(orderId);
      const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] || {});
      const raw = levels.find((l: any) => l.productId === 'prod-raw-1') as any;
      const fg = levels.find((l: any) => l.productId === 'prod-finished') as any;
      return {
        order: {
          status: order!.status,
          producedQuantity: order!.producedQuantity,
          scrappedQuantity: (order as any)!.scrappedQuantity,
          reworkQuantity: (order as any)!.reworkQuantity,
          totalMaterialCost: (order as any)!.totalMaterialCost,
          totalLaborCost: (order as any)!.totalLaborCost,
          totalOverheadCost: (order as any)!.totalOverheadCost,
          totalProductionCost: (order as any)!.totalProductionCost,
          productionVariance: (order as any)!.productionVariance,
          unitCost: (order as any)!.unitCost,
          materialIssueEntryId: (order as any)!.materialIssueEntryId,
          laborEntryId: (order as any)!.laborEntryId,
          overheadEntryId: (order as any)!.overheadEntryId,
          completionEntryId: (order as any)!.completionEntryId,
          varianceEntryId: (order as any)!.varianceEntryId,
        },
        rawQty: raw!.quantity,
        rawAvail: raw!.availableQuantity,
        fgQty: fg!.quantity,
        fgAvail: fg!.availableQuantity,
        movements: Object.keys(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] || {}).length,
        balances: Object.keys(mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] || {}).length,
        jes: Object.keys(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {}).length,
        completionAudits: getAuditLogs().filter(
          (a) => a.action === 'PRODUCTION_COMPLETED' || a.action === 'PRODUCTION_PARTIALLY_COMPLETED',
        ).length,
      };
    }

    async function expectPristineRollback(
      before: Awaited<ReturnType<typeof snapshotCompletionState>>,
      orderId: string,
    ) {
      const after = await snapshotCompletionState(orderId);
      // (1) production order status/quantities/costs/links unchanged
      expect(after.order).toEqual(before.order);
      // (2) raw-material stock unchanged
      expect(after.rawQty).toBe(before.rawQty);
      expect(after.rawAvail).toBe(before.rawAvail);
      // (3) finished-goods stock unchanged
      expect(after.fgQty).toBe(before.fgQty);
      expect(after.fgAvail).toBe(before.fgAvail);
      // (+ bonus) no stock movements written
      expect(after.movements).toBe(before.movements);
      // (4) WIP/account balances unchanged
      expect(after.balances).toBe(before.balances);
      // (5) no partial production JEs remain
      expect(after.jes).toBe(before.jes);
      // (6) no partial completion audit remains
      expect(after.completionAudits).toBe(before.completionAudits);
    }

    beforeEach(() => {
mockStore.data = {};
        seedComponentStockUnits();
        mockStore.docCounter = 0;
      mockStore.calls = [];
      vi.clearAllMocks();
      service = new ProductionService();
      mockResolveSuccess();
    });

    it('F1 failure (Material Issue): should rollback completely - no stock change, no order update, no JEs', async () => {
      const { order } = await setupFullChainOrder();
      const before = await snapshotCompletionState(order.id);

      mockResolveFailure('MATERIAL_ISSUE', 'F1 forced failure');

      const err = await service.completeProduction(order.id, 5, 'wh-1').then(
        () => null,
        (e) => e,
      );
      expect(err).toBeInstanceOf(AccountingPostingError);
      expect(err.message).toMatch('F1 forced failure');

      await expectPristineRollback(before, order.id);
    });

    it('F2 failure (Labor Absorption): should rollback completely', async () => {
      const { order } = await setupFullChainOrder();
      const before = await snapshotCompletionState(order.id);

      mockResolveFailure('LABOR_ABSORPTION', 'F2 forced failure');

      const err = await service.completeProduction(order.id, 5, 'wh-1').then(
        () => null,
        (e) => e,
      );
      expect(err).toBeInstanceOf(AccountingPostingError);
      expect(err.message).toMatch('F2 forced failure');

      await expectPristineRollback(before, order.id);
    });

    it('F3 failure (Overhead Absorption): should rollback completely', async () => {
      const { order } = await setupFullChainOrder();
      const before = await snapshotCompletionState(order.id);

      mockResolveFailure('OVERHEAD_ABSORPTION', 'F3 forced failure');

      const err = await service.completeProduction(order.id, 5, 'wh-1').then(
        () => null,
        (e) => e,
      );
      expect(err).toBeInstanceOf(AccountingPostingError);
      expect(err.message).toMatch('F3 forced failure');

      await expectPristineRollback(before, order.id);
    });

    it('F4 failure (Finished Goods Receipt): should rollback completely - no FG stock, no WIP clearance', async () => {
      const { order } = await setupFullChainOrder();
      const before = await snapshotCompletionState(order.id);

      mockResolveFailure('FINISHED_GOODS_RECEIPT', 'F4 forced failure');

      const err = await service.completeProduction(order.id, 5, 'wh-1').then(
        () => null,
        (e) => e,
      );
      expect(err).toBeInstanceOf(AccountingPostingError);
      expect(err.message).toMatch('F4 forced failure');

      await expectPristineRollback(before, order.id);
    });

    it('F5 failure (Production Variance): should rollback completely', async () => {
      // expectedProductionCost is already stubbed by setupFullChainOrder, so
      // F5 is required without any extra per-test seeding.
      const { order } = await setupFullChainOrder();
      const before = await snapshotCompletionState(order.id);

      mockResolveFailure('PRODUCTION_VARIANCE', 'F5 forced failure');

      const err = await service.completeProduction(order.id, 5, 'wh-1').then(
        () => null,
        (e) => e,
      );
      expect(err).toBeInstanceOf(AccountingPostingError);
      expect(err.message).toMatch('F5 forced failure');

      await expectPristineRollback(before, order.id);
    });
  });

  // =============================================================================
  // Successful completion with all F1-F5 links verified
  // =============================================================================
  //
  // Uses a REAL routing (standard costs) + REAL work center (rates) so F2/F3
  // carry non-zero amounts through the real costing services. The mocked
  // resolveEntry stands in for account configuration only.
  //   Material:  2 x 20 x 25                     = 1000 (F1)
  //   Labor:     (30 + 30) min / 60 x 120/hour   =  120 (F2)
  //   Overhead:  (30 + 30) min / 60 x 60 rate    =   60 (F3)
  //   Actual total                                = 1180 (F4)
  //   Expected:  (20 + 5 + 2)/unit x 20          =  540
  //   F5 variance: 1180 - 540                     = +640 unfavorable
  describe('completeProduction successful completion - full F1-F5 linkage', () => {
    function mockResolveSuccess() {
      vi.mocked(accountingEventHandler.resolveEntry).mockImplementation(async (event: any) => ({
        lines: [
          { accountId: 'acc-test-1', accountCode: '1000', accountName: 'Test Account 1', debit: event.data.amount || 0, credit: 0 },
          { accountId: 'acc-test-2', accountCode: '2000', accountName: 'Test Account 2', debit: 0, credit: event.data.amount || 0 },
        ],
        currency: 'SAR',
      }));
    }

    beforeEach(() => {
mockStore.data = {};
        seedComponentStockUnits();
        mockStore.docCounter = 0;
      mockStore.calls = [];
      vi.clearAllMocks();
      service = new ProductionService();
      mockResolveSuccess();
    });

    it('successful non-zero-cost completion → all required F1-F5 links exist', async () => {
      mockStore.data[COLLECTIONS.WORK_CENTERS] = {
        'wc-1': {
          id: 'wc-1', name: 'Cutting Dept', code: 'WC-1',
          costPerHour: 120, overheadRate: 60, isActive: true,
          createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
      };

      const routing = await routingService.createRouting({
        productId: 'prod-finished',
        name: 'Widget Routing',
        version: '1.0',
        steps: [
          { stepNumber: 1, name: 'Cutting', workCenterId: 'wc-1', workCenterName: 'Cutting Dept', setupTimeMinutes: 30, runTimeMinutes: 30, quantityPerStep: 1 },
        ],
        standardMaterialCostPerUnit: 20,
        standardLaborCostPerUnit: 5,
        standardOverheadCostPerUnit: 2,
      });
      await routingService.activateRouting(routing.id);

      const bom = await createActiveBom({
        productId: 'prod-finished',
        name: 'Costed Widget',
        version: '1.0',
        items: [{
          productId: 'prod-paid',
          productName: 'Paid Part',
          productCode: 'PP-001',
          quantity: 2,
          unit: 'pcs',
          unitCost: 25,
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 20,
        createdBy: 'user-1',
      });
      expect(order.routingId).toBe(routing.id);
      expect(order.expectedProductionCost).toBe(540);

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-paid', 'wh-1', 100, { productName: 'Paid Part', productCode: 'PP-001' });

      await service.completeProduction(order.id, 20, 'wh-1');

      const updatedOrder = await service.productionOrders.getById(order.id) as any;
      expect(updatedOrder!.status).toBe('completed');
      expect(updatedOrder!.producedQuantity).toBe(20);

      // All five F-links present and distinct
      const linkIds = [
        updatedOrder!.materialIssueEntryId,
        updatedOrder!.laborEntryId,
        updatedOrder!.overheadEntryId,
        updatedOrder!.completionEntryId,
        updatedOrder!.varianceEntryId,
      ];
      for (const linkId of linkIds) expect(linkId).toBeDefined();
      expect(new Set(linkIds).size).toBe(5);

      expect(updatedOrder!.totalMaterialCost).toBe(1000);
      expect(updatedOrder!.totalLaborCost).toBe(120);
      expect(updatedOrder!.totalOverheadCost).toBe(60);
      expect(updatedOrder!.totalProductionCost).toBe(1180);
      expect(updatedOrder!.unitCost).toBe(59);
      expect(updatedOrder!.productionVariance).toBe(640);

      // Five posted, balanced JEs carrying the production source types
      const jeEntries = Object.entries(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {}) as Array<[string, any]>;
      expect(jeEntries).toHaveLength(5);
      const keyByType = new Map(jeEntries.map(([key, je]) => [je.sourceDocumentType, key]));
      const bodyByType = new Map(jeEntries.map(([, je]) => [je.sourceDocumentType, je]));
      expect([...keyByType.keys()].sort()).toEqual(
        ['finished_goods_receipt', 'labor_absorption', 'material_issue', 'overhead_absorption', 'production_variance'].sort(),
      );
      for (const [, je] of jeEntries) {
        expect(je.status).toBe('posted');
        expect(je.sourceModule).toBe('production');
        expect(je.sourceDocumentId).toBe(order.id);
        expect(je.totalDebit).toBe(je.totalCredit);
      }
      expect(bodyByType.get('material_issue')!.totalDebit).toBe(1000);
      expect(bodyByType.get('labor_absorption')!.totalDebit).toBe(120);
      expect(bodyByType.get('overhead_absorption')!.totalDebit).toBe(60);
      expect(bodyByType.get('finished_goods_receipt')!.totalDebit).toBe(1180);
      // F5 carries the signed variance amount through the test-double lines
      // (the real handler abs()s it into Dr/Cr sides instead).
      expect(bodyByType.get('production_variance')!.totalDebit).toBe(640);

      // Every link id resolves to the JE of its own step
      expect(keyByType.get('material_issue')).toBe(updatedOrder!.materialIssueEntryId);
      expect(keyByType.get('labor_absorption')).toBe(updatedOrder!.laborEntryId);
      expect(keyByType.get('overhead_absorption')).toBe(updatedOrder!.overheadEntryId);
      expect(keyByType.get('finished_goods_receipt')).toBe(updatedOrder!.completionEntryId);
      expect(keyByType.get('production_variance')).toBe(updatedOrder!.varianceEntryId);

      // Balances: every debit landed on acc-test-1, every credit on acc-test-2
      const balances = mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] || {};
      expect(balances['acc-test-1_fp-1']!.periodDebit).toBe(3000);
      expect(balances['acc-test-1_fp-1']!.periodCredit).toBe(0);
      expect(balances['acc-test-2_fp-1']!.periodDebit).toBe(0);
      expect(balances['acc-test-2_fp-1']!.periodCredit).toBe(3000);

      // Physical stock moved: 40 consumed, 20 received (new FG level created)
      const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] || {}) as any[];
      expect(levels.find((l) => l.productId === 'prod-paid')!.quantity).toBe(60);
      expect(levels.find((l) => l.productId === 'prod-finished')!.quantity).toBe(20);
      const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] || {}) as any[];
      expect(movements).toHaveLength(2);

      // The open stage completed with this production
      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages).toHaveLength(1);
      expect(stages[0]!.status).toBe('completed');
      expect(stages[0]!.quantityCompleted).toBe(20);

      // Audit
      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'PRODUCTION_COMPLETED')).toBeTruthy();
    });

    it('completion without routing leaves skipped link fields unset', async () => {
      const bom = await createActiveBom({
        productId: 'prod-finished',
        name: 'Costed Widget',
        version: '1.0',
        items: [{
          productId: 'prod-paid',
          productName: 'Paid Part',
          productCode: 'PP-001',
          quantity: 2,
          unit: 'pcs',
          unitCost: 25,
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 5,
        createdBy: 'user-1',
      });
      expect(order.routingId).toBeUndefined();

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-paid', 'wh-1', 50, { productName: 'Paid Part', productCode: 'PP-001' });

      await service.completeProduction(order.id, 5, 'wh-1');

      const updatedOrder = await service.productionOrders.getById(order.id) as any;
      expect(updatedOrder!.status).toBe('completed');
      // F1 + F4 posted for a costed, routing-less order...
      expect(updatedOrder!.materialIssueEntryId).toBeDefined();
      expect(updatedOrder!.completionEntryId).toBeDefined();
      // ...while skipped steps stay unset. Value-based assertions (not `in`)
      // on purpose: the in-memory mock preserves present-but-undefined keys,
      // whereas the real client (lib/firebase.ts sets
      // ignoreUndefinedProperties: true) strips them — both read back as
      // undefined, which is what matters to every reader.
      expect(updatedOrder!.laborEntryId).toBeUndefined();
      expect(updatedOrder!.overheadEntryId).toBeUndefined();
      expect(updatedOrder!.varianceEntryId).toBeUndefined();
      expect(updatedOrder!.reworkNotes).toBeUndefined();
    });
  });

  // =============================================================================
  // Zero-cost completion → F4 behavior
  // =============================================================================
  //
  // INTENDED F4 BEHAVIOR (locked in by this test):
  //   When totalProductionCost === 0 the FINISHED_GOODS_RECEIPT (F4) step is
  //   SKIPPED — no `finished_goods_receipt` JE is created and completionEntryId
  //   stays absent — because there is no cost to move from WIP to FG.
  //   The PHYSICAL completion still happens: raw materials are consumed,
  //   finished goods are received, and the order completes with all-zero cost
  //   tracking. F1 still resolves (a balanced zero-amount JE — observed
  //   behavior, harmless: its balance postings net to zero).
  describe('completeProduction zero-cost completion - F4 behavior', () => {
    beforeEach(() => {
mockStore.data = {};
        seedComponentStockUnits();
        mockStore.docCounter = 0;
      mockStore.calls = [];
      vi.clearAllMocks();
      service = new ProductionService();
      vi.mocked(accountingEventHandler.resolveEntry).mockImplementation(async (event: any) => ({
        lines: [
          { accountId: 'acc-test-1', accountCode: '1000', accountName: 'Test Account 1', debit: event.data.amount || 0, credit: 0 },
          { accountId: 'acc-test-2', accountCode: '2000', accountName: 'Test Account 2', debit: 0, credit: event.data.amount || 0 },
        ],
        currency: 'SAR',
      }));
    });

    it('zero-cost completion → physical receipt YES, F4 JE skipped (per design)', async () => {
      const bom = await createActiveBom({
        productId: 'prod-finished',
        name: 'Zero Cost Widget',
        version: '1.0',
        items: [{
          productId: 'prod-free',
          productName: 'Free Part',
          productCode: 'FP-001',
          quantity: 1,
          unit: 'pcs',
          unitCost: 0,
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-free', 'wh-1', 100, { productName: 'Free Part', productCode: 'FP-001' });

      await service.completeProduction(order.id, 10, 'wh-1');

      const updatedOrder = await service.productionOrders.getById(order.id) as any;
      expect(updatedOrder!.status).toBe('completed');
      expect(updatedOrder!.producedQuantity).toBe(10);

      // Physical receipt happened despite zero cost
      const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] || {}) as any[];
      expect(levels.find((l) => l.productId === 'prod-free')!.quantity).toBe(90);
      const finishedLevel = levels.find((l) => l.productId === 'prod-finished');
      expect(finishedLevel).toBeDefined();
      expect(finishedLevel!.quantity).toBe(10);

      // All costs zero
      expect(updatedOrder!.totalMaterialCost).toBe(0);
      expect(updatedOrder!.totalLaborCost).toBe(0);
      expect(updatedOrder!.totalOverheadCost).toBe(0);
      expect(updatedOrder!.totalProductionCost).toBe(0);
      expect(updatedOrder!.unitCost).toBe(0);

      // F4 (FG receipt JE) is SKIPPED when totalProductionCost === 0:
      // no finished_goods_receipt JE exists and the link stays unset.
      // (Value-based assertion: the mock preserves present-but-undefined
      // keys while the real client strips them via ignoreUndefinedProperties
      // — both read back as undefined.)
      const jeEntries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {}) as any[];
      expect(jeEntries.some((je) => je.sourceDocumentType === 'finished_goods_receipt')).toBe(false);
      expect(updatedOrder!.completionEntryId).toBeUndefined();

      // A zero-amount F1 is not posted either. Previously one balanced 0/0
      // material_issue entry was created: a journal document that moves no
      // money in either direction but shows up in the ledger as activity, and
      // whose id was stored on the order. M11 suppresses it, so the completion
      // writes no accounting document at all.
      expect(jeEntries).toHaveLength(0);
      expect(updatedOrder!.materialIssueEntryId).toBeUndefined();
      expect(updatedOrder!.materialIssueEntryIds).toBeUndefined();

      // Completion audit still written (physical completion is real)
      expect(getAuditLogs().some((a) => a.action === 'PRODUCTION_COMPLETED')).toBe(true);
    });
  });

  // ============================================================================
  // Costing-failure policy: a failed cost computation must never yield a
  // finished-goods receipt at cost 0 while materials are consumed for real.
  // Material costing always aborts; labor/overhead abort when the order
  // carries an expectedProductionCost anchor; variance failure always aborts
  // when the anchor exists.
  // ============================================================================
  describe('completeProduction costing failures fail loud', () => {
    function rmQtyLocal(): number {
      const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] ?? {}) as Record<string, unknown>[];
      const raw = levels.find((l) => l.productId === 'prod-raw-1');
      return (raw?.quantity as number) ?? 0;
    }
    function fgQtyLocal(): number {
      const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] ?? {}) as Record<string, unknown>[];
      const fg = levels.find((l) => l.productId === 'prod-finished');
      return (fg?.quantity as number) ?? 0;
    }

    const setupCostedOrder = async (opts: { withExpectedCost: boolean }) => {
      const bom = await createActiveBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{
          productId: 'prod-raw-1',
          productName: 'Raw Material A',
          productCode: 'RMA-001',
          quantity: 2,
          unit: 'pcs',
          unitCost: 25,
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        // The production warehouse: components are drawn from it and finished
        // goods are received into it, so the material hold lives here too.
        warehouseId: 'wh-1',
        quantity: 5,
        createdBy: 'user-1',
      });

      const updates: Record<string, unknown> = {
        expectedMaterialCost: 100,
        expectedLaborCost: 0,
        expectedOverheadCost: 0,
      };
      if (opts.withExpectedCost) {
        updates.expectedProductionCost = 100;
      }
      await service.productionOrders.update(order.id, updates);

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-raw-1', 'wh-1', 50, { productName: 'Raw Material A', productCode: 'RMA-001' });
      seedStockLevel('prod-finished', 'wh-1', 0, { productName: 'Finished Widget', productCode: 'FIN-001' });

      return { order, bom };
    };

    it('aborts completion when material costing fails, consuming nothing', async () => {
      const { order } = await setupCostedOrder({ withExpectedCost: true });
      const matSpy = vi.spyOn(materialCostingService, 'computeMaterialCost')
        .mockRejectedValueOnce(new Error('BOM cost broken'));

      await expect(service.completeProduction(order.id, 5, 'wh-1'))
        .rejects.toThrow(/Material costing failed.*BOM cost broken/);

      // Nothing moved: no consumption, no FG receipt, no journal entries.
      expect(rmQtyLocal()).toBe(50);
      expect(fgQtyLocal()).toBe(0);
      expect(Object.keys(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(0);
      expect(Object.keys(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {})).toHaveLength(0);
      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('processing');
      matSpy.mockRestore();
    });

    it('aborts when labor costing fails on an order with an expected-cost anchor', async () => {
      const { order } = await setupCostedOrder({ withExpectedCost: true });
      // Give the order a routingId with no routing doc → computeLaborCost throws.
      await service.productionOrders.update(order.id, { routingId: 'routing-missing' });

      await expect(service.completeProduction(order.id, 5, 'wh-1'))
        .rejects.toThrow(/Labor costing failed.*Routing not found/);

      expect(rmQtyLocal()).toBe(50);
      expect(fgQtyLocal()).toBe(0);
      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('processing');
    });

    it('degrades labor costing failure to 0 when no expected-cost anchor exists', async () => {
      const { order } = await setupCostedOrder({ withExpectedCost: false });
      await service.productionOrders.update(order.id, { routingId: 'routing-missing' });

      // F2/F3 still resolve (routingId set) — mocked resolveEntry returns lines.
      await service.completeProduction(order.id, 5, 'wh-1');

      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('completed');
      expect(updated!.totalLaborCost).toBe(0);
      expect(updated!.totalMaterialCost).toBe(250); // 2 x 5 x 25
    });

    it('aborts when variance computation fails on an order with an anchor', async () => {
      const { order } = await setupCostedOrder({ withExpectedCost: true });
      const varSpy = vi.spyOn(productionVarianceService, 'computeProductionVariance')
        .mockRejectedValueOnce(new Error('variance engine down'));

      await expect(service.completeProduction(order.id, 5, 'wh-1'))
        .rejects.toThrow(/Production variance computation failed.*variance engine down/);

      expect(rmQtyLocal()).toBe(50);
      expect(fgQtyLocal()).toBe(0);
      expect(Object.keys(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(0);
      varSpy.mockRestore();
    });
  });

  describe('listProductionOrdersForPlanning', () => {
    it('excludes invalid draft status from the planning query', async () => {
      // Insert orders with valid and invalid statuses into the mock store.
      mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
        'order-draft': {
          id: 'order-draft',
          orderNumber: 'PO-DRAFT',
          status: 'draft',
          productId: 'prod-1',
          bomId: 'bom-1',
          quantity: 10,
          producedQuantity: 0,
        } as any,
        'order-pending': {
          id: 'order-pending',
          orderNumber: 'PO-PENDING',
          status: 'pending',
          productId: 'prod-1',
          bomId: 'bom-1',
          quantity: 10,
          producedQuantity: 0,
        } as any,
        'order-completed': {
          id: 'order-completed',
          orderNumber: 'PO-COMPLETED',
          status: 'completed',
          productId: 'prod-1',
          bomId: 'bom-1',
          quantity: 10,
          producedQuantity: 10,
        } as any,
      };

      const result = await service.listProductionOrdersForPlanning();

      const statuses = result.orders.map((o) => o.status);
      expect(statuses).not.toContain('draft');
      expect(statuses).toContain('pending');
      expect(statuses).toContain('completed');
      expect(result.orders).toHaveLength(2);
    });
  });
});
