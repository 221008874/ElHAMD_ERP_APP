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
        if (typeof dv === 'string' && typeof c.value === 'string' && dv < c.value) return false;
      } else if (c.op === '<=') {
        const dv = docVal[c.field];
        if (typeof dv === 'number' && typeof c.value === 'number' && dv > c.value) return false;
        if (typeof dv === 'string' && typeof c.value === 'string' && dv > c.value) return false;
      }
    }
    return true;
  }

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
const { productionStageService } = await import('../ProductionStageService');
const { routingService } = await import('../RoutingService');
const { accountingEventHandler } = await import('../AccountingEventHandler');
const { materialCostingService } = await import('../MaterialCostingService');
const { laborCostingService } = await import('../LaborCostingService');
const { productionVarianceService } = await import('../ProductionVarianceService');

function seedStockLevel(productId: string, warehouseId: string, quantity: number, opts?: { productName?: string; productCode?: string; reservedQuantity?: number }) {
  const col = COLLECTIONS.STOCK_LEVELS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const id = `${productId}_${warehouseId}`;
  mockStore.data[col][id] = {
    id,
    productId,
    warehouseId,
    productName: opts?.productName ?? 'Test Material',
    productCode: opts?.productCode ?? 'TM-001',
    quantity,
    reservedQuantity: opts?.reservedQuantity ?? 0,
    availableQuantity: quantity - (opts?.reservedQuantity ?? 0),
    quarantinedQuantity: 0,
    blockedQuantity: 0,
    minimumStockLevel: 5,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
  return mockStore.data[col][id];
}

function getLevels(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.STOCK_LEVELS];
  if (!col) return [];
  return Object.values(col);
}

function getMovements(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.STOCK_MOVEMENTS];
  if (!col) return [];
  return Object.values(col);
}

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

function seedProduct(id: string, data: Record<string, unknown>) {
  const col = COLLECTIONS.PRODUCTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = { id, createdAt: mockTimestamp, updatedAt: mockTimestamp, ...data };
  return mockStore.data[col][id]!;
}

function seedBom(id: string, data: Record<string, unknown>) {
  const col = COLLECTIONS.BOMS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = { id, status: 'active', createdAt: mockTimestamp, updatedAt: mockTimestamp, ...data };
  return mockStore.data[col][id]!;
}

const createActiveBom = async (data: Record<string, unknown>) => {
  const service = new ProductionService();
  const bom = await service.createBom(data);
  await service.activateBom(bom.id);
  return bom;
};

describe('ProductionMultiStage — chocolate spread bulk + packaging', () => {
  let service: ProductionService;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new ProductionService();
  });

  const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
  const approveAndStart = async (orderId: string) => {
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
    await service.approveProductionOrder(orderId);
    await service.startProduction(orderId);
  };

  describe('bulk chocolate stage 1', () => {
    it('produces 300 kg bulk chocolate and receives it into intermediate inventory', async () => {
      // Master data: cocoa & sugar are raw materials stocked in kg
      seedProduct('prod-cocoa', { code: 'RM-001', name: 'Cocoa Powder', unit: 'kg', baseUnit: 'kg', unitPrice: 0, costPrice: 20, isActive: true });
      seedProduct('prod-sugar', { code: 'RM-002', name: 'Sugar', unit: 'kg', baseUnit: 'kg', unitPrice: 0, costPrice: 10, isActive: true });
      seedProduct('prod-bulk-chocolate', { code: 'INT-001', name: 'Bulk Chocolate', unit: 'kg', baseUnit: 'kg', itemType: 'semi_finished', unitPrice: 0, costPrice: 0, isActive: true });

      // Stock: 1000 kg cocoa, 1000 kg sugar
      seedStockLevel('prod-cocoa', 'wh-1', 1000, { productName: 'Cocoa Powder', productCode: 'RM-001' });
      seedStockLevel('prod-sugar', 'wh-1', 1000, { productName: 'Sugar', productCode: 'RM-002' });

      // Bulk BOM: 0.6 kg cocoa + 0.4 kg sugar per 1 kg bulk chocolate, all in kg
      const bom = await createActiveBom({
        productId: 'prod-bulk-chocolate',
        name: 'Bulk Chocolate Recipe',
        version: '1.0',
        items: [
          { productId: 'prod-cocoa', productCode: 'RM-001', productName: 'Cocoa Powder', quantity: 0.6, unit: 'kg', unitCost: 20, wastePercentage: 0 },
          { productId: 'prod-sugar', productCode: 'RM-002', productName: 'Sugar', quantity: 0.4, unit: 'kg', unitCost: 10, wastePercentage: 0 },
        ],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-bulk-chocolate',
        bomId: bom.id,
        warehouseId: 'wh-1',
        quantity: 300,
        createdBy: 'user-1',
      });

      await approveAndStart(order.id);
      await service.completeProduction(order.id, 300, 'wh-1');

      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('completed');
      expect(updated!.producedQuantity).toBe(300);

      // Cocoa consumed: 0.6 × 300 = 180 kg
      const cocoaLevel = getLevels().find((l: any) => l.productId === 'prod-cocoa') as any;
      expect(cocoaLevel.quantity).toBe(820);
      expect(cocoaLevel.availableQuantity).toBe(820);

      // Sugar consumed: 0.4 × 300 = 120 kg
      const sugarLevel = getLevels().find((l: any) => l.productId === 'prod-sugar') as any;
      expect(sugarLevel.quantity).toBe(880);
      expect(sugarLevel.availableQuantity).toBe(880);

      // Bulk chocolate received: 300 kg
      const bulkLevel = getLevels().find((l: any) => l.productId === 'prod-bulk-chocolate') as any;
      expect(bulkLevel).toBeDefined();
      expect(bulkLevel.quantity).toBe(300);
      expect(bulkLevel.availableQuantity).toBe(300);

      // Movements: 2 out (cocoa, sugar) + 1 in (bulk)
      const movements = getMovements();
      const outMovements = movements.filter((m: any) => m.movementType === 'out');
      const inMovements = movements.filter((m: any) => m.movementType === 'in');
      expect(outMovements.length).toBe(2);
      expect(inMovements.length).toBe(1);
      expect((inMovements[0] as any).quantity).toBe(300);
      expect((inMovements[0] as any).productId).toBe('prod-bulk-chocolate');
    });

    it('supports partial bulk production and remaining intermediate stock', async () => {
      seedProduct('prod-cocoa', { code: 'RM-001', name: 'Cocoa Powder', unit: 'kg', baseUnit: 'kg', unitPrice: 0, costPrice: 20, isActive: true });
      seedProduct('prod-sugar', { code: 'RM-002', name: 'Sugar', unit: 'kg', baseUnit: 'kg', unitPrice: 0, costPrice: 10, isActive: true });
      seedProduct('prod-bulk-chocolate', { code: 'INT-001', name: 'Bulk Chocolate', unit: 'kg', baseUnit: 'kg', itemType: 'semi_finished', unitPrice: 0, costPrice: 0, isActive: true });

      seedStockLevel('prod-cocoa', 'wh-1', 1000, { productName: 'Cocoa Powder', productCode: 'RM-001' });
      seedStockLevel('prod-sugar', 'wh-1', 1000, { productName: 'Sugar', productCode: 'RM-002' });

      const bom = await createActiveBom({
        productId: 'prod-bulk-chocolate',
        name: 'Bulk Chocolate Recipe',
        version: '1.0',
        items: [
          { productId: 'prod-cocoa', productCode: 'RM-001', productName: 'Cocoa Powder', quantity: 0.6, unit: 'kg', unitCost: 20, wastePercentage: 0 },
          { productId: 'prod-sugar', productCode: 'RM-002', productName: 'Sugar', quantity: 0.4, unit: 'kg', unitCost: 10, wastePercentage: 0 },
        ],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-bulk-chocolate',
        bomId: bom.id,
        warehouseId: 'wh-1',
        quantity: 300,
        createdBy: 'user-1',
      });

      await approveAndStart(order.id);
      // First partial: 100 kg
      await service.completeProduction(order.id, 100, 'wh-1');

      let updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('partially_completed');
      expect(updated!.producedQuantity).toBe(100);

      // Second partial: 200 kg (total 300)
      await service.completeProduction(order.id, 200, 'wh-1');

      updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('completed');
      expect(updated!.producedQuantity).toBe(300);

      // Bulk received: 300 kg total
      const bulkLevel = getLevels().find((l: any) => l.productId === 'prod-bulk-chocolate') as any;
      expect(bulkLevel.quantity).toBe(300);
    });
  });

  describe('packaging stage 2', () => {
    beforeEach(async () => {
      // Shared fixtures: bulk chocolate + packaging materials + jar products
      seedProduct('prod-bulk-chocolate', { code: 'INT-001', name: 'Bulk Chocolate', unit: 'kg', baseUnit: 'kg', itemType: 'semi_finished', unitPrice: 0, costPrice: 0, isActive: true });
      seedProduct('prod-foil-wrapper', { code: 'RM-003', name: 'Foil Wrapper', unit: 'kg', baseUnit: 'kg', unitPrice: 0, costPrice: 2, isActive: true });
      seedProduct('prod-jar-200g', { code: 'FG-001', name: 'Chocolate Jar 200g', unit: 'kg', baseUnit: 'kg', itemType: 'finished_product', unitPrice: 0, costPrice: 0, packageSize: 0.2, packageUnit: 'kg', isActive: true });
      seedProduct('prod-jar-500g', { code: 'FG-002', name: 'Chocolate Jar 500g', unit: 'kg', baseUnit: 'kg', itemType: 'finished_product', unitPrice: 0, costPrice: 0, packageSize: 0.5, packageUnit: 'kg', isActive: true });
      seedProduct('prod-jar-1kg', { code: 'FG-003', name: 'Chocolate Jar 1kg', unit: 'kg', baseUnit: 'kg', itemType: 'finished_product', unitPrice: 0, costPrice: 0, packageSize: 1, packageUnit: 'kg', isActive: true });

      seedStockLevel('prod-bulk-chocolate', 'wh-1', 0, { productName: 'Bulk Chocolate', productCode: 'INT-001' });
      seedStockLevel('prod-foil-wrapper', 'wh-1', 1000, { productName: 'Foil Wrapper', productCode: 'RM-003' });
    });

    const jarBom = async (productId: string, bulkQtyPerJar: number, wrapperQtyPerJar: number, wrapperCost: number, bulkCost: number) => {
      return createActiveBom({
        productId,
        name: `${productId} Packaging BOM`,
        version: '1.0',
        items: [
          { productId: 'prod-bulk-chocolate', productCode: 'INT-001', productName: 'Bulk Chocolate', quantity: bulkQtyPerJar, unit: 'kg', unitCost: bulkCost, wastePercentage: 0 },
          { productId: 'prod-foil-wrapper', productCode: 'RM-003', productName: 'Foil Wrapper', quantity: wrapperQtyPerJar, unit: 'kg', unitCost: wrapperCost, wastePercentage: 0 },
        ],
      });
    };

    it('produces 500 x 200g jars consuming 100 kg bulk + packaging', async () => {
      seedStockLevel('prod-bulk-chocolate', 'wh-1', 300, { productName: 'Bulk Chocolate', productCode: 'INT-001' });
      const bom = await jarBom('prod-jar-200g', 0.2, 0.02, 2, 30);

      const order = await service.createProductionOrder({
        productId: 'prod-jar-200g',
        bomId: bom.id,
        warehouseId: 'wh-1',
        quantity: 500,
        createdBy: 'user-1',
      });

      await approveAndStart(order.id);
      await service.completeProduction(order.id, 500, 'wh-1');

      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('completed');
      expect(updated!.producedQuantity).toBe(500);

      // Bulk consumed: 0.2 × 500 = 100 kg
      const bulkLevel = getLevels().find((l: any) => l.productId === 'prod-bulk-chocolate') as any;
      expect(bulkLevel.quantity).toBe(200); // 300 - 100

      // Foil wrapper consumed: 0.02 × 500 = 10 kg
      const wrapperLevel = getLevels().find((l: any) => l.productId === 'prod-foil-wrapper') as any;
      expect(wrapperLevel.quantity).toBe(990); // 1000 - 10

      // 200g jars received: 500 kg total (500 × 1 kg unit basis? No — 500 units of jar product)
      const jarLevel = getLevels().find((l: any) => l.productId === 'prod-jar-200g') as any;
      expect(jarLevel).toBeDefined();
      expect(jarLevel.quantity).toBe(500);
      expect(jarLevel.availableQuantity).toBe(500);
    });

    it('produces 200 x 500g jars consuming 100 kg bulk + packaging', async () => {
      seedStockLevel('prod-bulk-chocolate', 'wh-1', 300, { productName: 'Bulk Chocolate', productCode: 'INT-001' });
      const bom = await jarBom('prod-jar-500g', 0.5, 0.03, 3, 30);

      const order = await service.createProductionOrder({
        productId: 'prod-jar-500g',
        bomId: bom.id,
        warehouseId: 'wh-1',
        quantity: 200,
        createdBy: 'user-1',
      });

      await approveAndStart(order.id);
      await service.completeProduction(order.id, 200, 'wh-1');

      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('completed');
      expect(updated!.producedQuantity).toBe(200);

      // Bulk consumed: 0.5 × 200 = 100 kg
      const bulkLevel = getLevels().find((l: any) => l.productId === 'prod-bulk-chocolate') as any;
      expect(bulkLevel.quantity).toBe(200);

      // Foil wrapper consumed: 0.03 × 200 = 6 kg
      const wrapperLevel = getLevels().find((l: any) => l.productId === 'prod-foil-wrapper') as any;
      expect(wrapperLevel.quantity).toBe(994);

      // 500g jars received: 200 units
      const jarLevel = getLevels().find((l: any) => l.productId === 'prod-jar-500g') as any;
      expect(jarLevel.quantity).toBe(200);
    });

    it('produces 50 x 1kg jars consuming 50 kg bulk + packaging', async () => {
      seedStockLevel('prod-bulk-chocolate', 'wh-1', 300, { productName: 'Bulk Chocolate', productCode: 'INT-001' });
      const bom = await jarBom('prod-jar-1kg', 1, 0.05, 5, 30);

      const order = await service.createProductionOrder({
        productId: 'prod-jar-1kg',
        bomId: bom.id,
        warehouseId: 'wh-1',
        quantity: 50,
        createdBy: 'user-1',
      });

      await approveAndStart(order.id);
      await service.completeProduction(order.id, 50, 'wh-1');

      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('completed');
      expect(updated!.producedQuantity).toBe(50);

      // Bulk consumed: 1 × 50 = 50 kg
      const bulkLevel = getLevels().find((l: any) => l.productId === 'prod-bulk-chocolate') as any;
      expect(bulkLevel.quantity).toBe(250);

      // Foil wrapper consumed: 0.05 × 50 = 2.5 kg
      const wrapperLevel = getLevels().find((l: any) => l.productId === 'prod-foil-wrapper') as any;
      expect(wrapperLevel.quantity).toBe(997.5);

      // 1kg jars received: 50 units
      const jarLevel = getLevels().find((l: any) => l.productId === 'prod-jar-1kg') as any;
      expect(jarLevel.quantity).toBe(50);
    });

    it('full scenario: bulk 300kg -> jars consume 250kg -> remaining 50kg', async () => {
      // Stage 1: produce 300 kg bulk
      seedProduct('prod-cocoa', { code: 'RM-001', name: 'Cocoa Powder', unit: 'kg', baseUnit: 'kg', unitPrice: 0, costPrice: 20, isActive: true });
      seedProduct('prod-sugar', { code: 'RM-002', name: 'Sugar', unit: 'kg', baseUnit: 'kg', unitPrice: 0, costPrice: 10, isActive: true });

      seedStockLevel('prod-cocoa', 'wh-1', 1000, { productName: 'Cocoa Powder', productCode: 'RM-001' });
      seedStockLevel('prod-sugar', 'wh-1', 1000, { productName: 'Sugar', productCode: 'RM-002' });

      const bulkBom = await createActiveBom({
        productId: 'prod-bulk-chocolate',
        name: 'Bulk Chocolate Recipe',
        version: '1.0',
        items: [
          { productId: 'prod-cocoa', productCode: 'RM-001', productName: 'Cocoa Powder', quantity: 0.6, unit: 'kg', unitCost: 20, wastePercentage: 0 },
          { productId: 'prod-sugar', productCode: 'RM-002', productName: 'Sugar', quantity: 0.4, unit: 'kg', unitCost: 10, wastePercentage: 0 },
        ],
      });

      const bulkOrder = await service.createProductionOrder({
        productId: 'prod-bulk-chocolate',
        bomId: bulkBom.id,
        warehouseId: 'wh-1',
        quantity: 300,
        createdBy: 'user-1',
      });
      await approveAndStart(bulkOrder.id);
      await service.completeProduction(bulkOrder.id, 300, 'wh-1');

      // Confirm 300 kg bulk on hand
      let bulkLevel = getLevels().find((l: any) => l.productId === 'prod-bulk-chocolate') as any;
      expect(bulkLevel.quantity).toBe(300);

      // Stage 2: three packaging orders consuming 250 kg total
      const b200g = await jarBom('prod-jar-200g', 0.2, 0.02, 2, 30);
      const b500g = await jarBom('prod-jar-500g', 0.5, 0.03, 3, 30);
      const b1kg = await jarBom('prod-jar-1kg', 1, 0.05, 5, 30);

      const o200g = await service.createProductionOrder({ productId: 'prod-jar-200g', bomId: b200g.id, warehouseId: 'wh-1', quantity: 500, createdBy: 'user-1' });
      const o500g = await service.createProductionOrder({ productId: 'prod-jar-500g', bomId: b500g.id, warehouseId: 'wh-1', quantity: 200, createdBy: 'user-1' });
      const o1kg = await service.createProductionOrder({ productId: 'prod-jar-1kg', bomId: b1kg.id, warehouseId: 'wh-1', quantity: 50, createdBy: 'user-1' });

      await approveAndStart(o200g.id);
      await service.completeProduction(o200g.id, 500, 'wh-1');

      await approveAndStart(o500g.id);
      await service.completeProduction(o500g.id, 200, 'wh-1');

      await approveAndStart(o1kg.id);
      await service.completeProduction(o1kg.id, 50, 'wh-1');

      // Remaining bulk: 300 - 100 - 100 - 50 = 50 kg
      bulkLevel = getLevels().find((l: any) => l.productId === 'prod-bulk-chocolate') as any;
      expect(bulkLevel.quantity).toBe(50);
      expect(bulkLevel.availableQuantity).toBe(50);

      // Finished inventory
      const jar200g = getLevels().find((l: any) => l.productId === 'prod-jar-200g') as any;
      expect(jar200g.quantity).toBe(500);
      const jar500g = getLevels().find((l: any) => l.productId === 'prod-jar-500g') as any;
      expect(jar500g.quantity).toBe(200);
      const jar1kg = getLevels().find((l: any) => l.productId === 'prod-jar-1kg') as any;
      expect(jar1kg.quantity).toBe(50);

      // Packaging consumed: 0.02×500 + 0.03×200 + 0.05×50 = 10 + 6 + 2.5 = 18.5 kg
      const wrapperLevel = getLevels().find((l: any) => l.productId === 'prod-foil-wrapper') as any;
      expect(wrapperLevel.quantity).toBe(981.5);
    });

    it('propagates intermediate manufacturing cost into finished product cost', async () => {
      seedProduct('prod-cocoa', { code: 'RM-001', name: 'Cocoa Powder', unit: 'kg', baseUnit: 'kg', unitPrice: 0, costPrice: 20, isActive: true });
      seedProduct('prod-sugar', { code: 'RM-002', name: 'Sugar', unit: 'kg', baseUnit: 'kg', unitPrice: 0, costPrice: 10, isActive: true });
      seedProduct('prod-foil-wrapper', { code: 'RM-003', name: 'Foil Wrapper', unit: 'kg', baseUnit: 'kg', unitPrice: 0, costPrice: 2, isActive: true });
      seedStockLevel('prod-cocoa', 'wh-1', 1000, { productName: 'Cocoa Powder', productCode: 'RM-001' });
      seedStockLevel('prod-sugar', 'wh-1', 1000, { productName: 'Sugar', productCode: 'RM-002' });
      seedStockLevel('prod-foil-wrapper', 'wh-1', 1000, { productName: 'Foil Wrapper', productCode: 'RM-003' });

      // Bulk chocolate cost: 0.6 kg cocoa @ 20 + 0.4 kg sugar @ 10 = 12 + 4 = 16 SAR per kg
      const bulkBom = await createActiveBom({
        productId: 'prod-bulk-chocolate',
        name: 'Bulk Chocolate Recipe',
        version: '1.0',
        items: [
          { productId: 'prod-cocoa', productCode: 'RM-001', productName: 'Cocoa Powder', quantity: 0.6, unit: 'kg', unitCost: 20, wastePercentage: 0 },
          { productId: 'prod-sugar', productCode: 'RM-002', productName: 'Sugar', quantity: 0.4, unit: 'kg', unitCost: 10, wastePercentage: 0 },
        ],
      });

      const bulkOrder = await service.createProductionOrder({
        productId: 'prod-bulk-chocolate',
        bomId: bulkBom.id,
        warehouseId: 'wh-1',
        quantity: 300,
        createdBy: 'user-1',
      });
      await approveAndStart(bulkOrder.id);
      await service.completeProduction(bulkOrder.id, 300, 'wh-1');

      const bulkCostResult = await materialCostingService.computeMaterialCost(bulkOrder.id);
      expect(bulkCostResult.totalMaterialCost).toBe(4800); // 16 × 300

      // Packaging BOM: 0.2 kg bulk @ 16 SAR/kg + 0.02 kg wrapper @ 2 = 3.2 + 0.04 = 3.24 per jar
      // Author the downstream BOM with unitCost = actual intermediate unit cost
      const jarBom = await createActiveBom({
        productId: 'prod-jar-200g',
        name: '200g Jar Packaging',
        version: '1.0',
        items: [
          { productId: 'prod-bulk-chocolate', productCode: 'INT-001', productName: 'Bulk Chocolate', quantity: 0.2, unit: 'kg', unitCost: 16, wastePercentage: 0 },
          { productId: 'prod-foil-wrapper', productCode: 'RM-003', productName: 'Foil Wrapper', quantity: 0.02, unit: 'kg', unitCost: 2, wastePercentage: 0 },
        ],
      });

      const jarOrder = await service.createProductionOrder({
        productId: 'prod-jar-200g',
        bomId: jarBom.id,
        warehouseId: 'wh-1',
        quantity: 500,
        createdBy: 'user-1',
      });
      await approveAndStart(jarOrder.id);
      await service.completeProduction(jarOrder.id, 500, 'wh-1');

      const jarCostResult = await materialCostingService.computeMaterialCost(jarOrder.id);
      // 500 × (0.2 × 16 + 0.02 × 2) = 500 × 3.24 = 1620
      expect(jarCostResult.totalMaterialCost).toBe(1620);

      const jarOrderDoc = await service.productionOrders.getById(jarOrder.id);
      expect(jarOrderDoc!.totalMaterialCost).toBe(1620);
    });

    it('rejects insufficient intermediate stock and rolls back atomically', async () => {
      // Only 10 kg bulk on hand, order needs 0.5 × 200 = 100 kg at start (material hold)
      seedStockLevel('prod-bulk-chocolate', 'wh-1', 10, { productName: 'Bulk Chocolate', productCode: 'INT-001' });

      const bom = await jarBom('prod-jar-500g', 0.5, 0.03, 3, 30);
      const order = await service.createProductionOrder({
        productId: 'prod-jar-500g',
        bomId: bom.id,
        warehouseId: 'wh-1',
        quantity: 200,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);

      // startProduction takes the material hold for the FULL order quantity —
      // insufficient stock rejects here, before any stock is moved.
      await expect(service.startProduction(order.id)).rejects.toThrow(/Insufficient|insufficient/);

      // Stock must be unchanged (atomic rollback — the hold was never taken)
      const bulkLevel = getLevels().find((l: any) => l.productId === 'prod-bulk-chocolate') as any;
      expect(bulkLevel.quantity).toBe(10);
      expect(bulkLevel.availableQuantity).toBe(10);

      const wrapperLevel = getLevels().find((l: any) => l.productId === 'prod-foil-wrapper') as any;
      expect(wrapperLevel.quantity).toBe(1000);

      // Order remains approved, never entered processing
      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('approved');
      expect(updated!.producedQuantity).toBe(0);
    });
  });
});
