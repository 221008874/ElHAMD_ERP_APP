import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { Permissions } from '../../constants/permissions';
import { AuthorizationService } from '../AuthorizationService';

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
          data: () => {
            const { id: _id, ...rest } = d;
            return rest;
          },
        })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      const entry = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = entry;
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
      const parsedConstraints: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as Record<string, unknown>) && 'op' in (c as Record<string, unknown>)) {
          parsedConstraints.push(c as { field: string; op: string; value: unknown });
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
      fromDate: vi.fn((date: Date) => date),
    },
    runTransaction: vi.fn(async (_db: unknown, callback: (txn: { get: Function; set: Function; update: Function; delete: Function }) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const colData = mockStore.data[ref.col];
          const docData = colData?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (mockStore.data[ref.col]?.[ref.id]) {
            mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
          }
        },
        delete: (ref: { col: string; id: string }) => {
          delete mockStore.data[ref.col]?.[ref.id];
        },
      };
      return callback(txn);
    }),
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

const { InventoryService } = await import('../InventoryService');
const { ProcurementService } = await import('../ProcurementService');
const { ProductionService } = await import('../ProductionService');
const { SalesService } = await import('../SalesService');
const { AuthorizationService } = await import('../AuthorizationService');

function seedStockLevel(productId: string, warehouseId: string, quantity: number, opts?: { productName?: string; productCode?: string; reservedQuantity?: number }) {
  const col = COLLECTIONS.STOCK_LEVELS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  // The deterministic id `InventoryTransactionService.stockLevelId` builds, so a
  // later seed REPLACES this level rather than shadowing it — production resolves
  // a level by that id first, and a synthetic id only worked via the query
  // fallback, which returns an arbitrary match once a product has two levels.
  const id = `${productId}_${warehouseId}`;
  const reservedQuantity = opts?.reservedQuantity ?? Number(mockStore.data[col][id]?.reservedQuantity ?? 0);
  mockStore.data[col][id] = {
    id,
    productId,
    warehouseId,
    productName: opts?.productName ?? 'Test Product',
    productCode: opts?.productCode ?? 'TP-001',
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

function seedProducts() {
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', code: 'PC-1', name: 'Widget', unit: 'pcs', baseUnit: 'pcs', unitPrice: 5, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    // A2-iii′: the completion-time unit guard reads the component's stock unit
    // from its product master. Without this the BOM line's `unit` cannot be
    // checked against anything, and completion is refused before it ever reaches
    // the insufficient-stock path this file is about.
    'prod-raw': { id: 'prod-raw', code: 'RAW', name: 'Raw', unit: 'pcs', baseUnit: 'pcs', unitPrice: 5, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'prod-finished': { id: 'prod-finished', code: 'FG-1', name: 'Finished', unit: 'pcs', baseUnit: 'pcs', unitPrice: 0, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

/** Parent warehouses the transfer fixtures reference — create validates them. */
function seedWarehouses() {
  mockStore.data[COLLECTIONS.WAREHOUSES] = {
    'wh-src': { id: 'wh-src', name: 'Source', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'wh-dst': { id: 'wh-dst', name: 'Destination', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'wh-1': { id: 'wh-1', name: 'Main', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

function actAs(userId: string) {
  const ctx = { ...mockAuthCtx, userId, userEmail: `${userId}@test.com` };
  vi.mocked(AuthorizationService.requirePermission).mockResolvedValue(ctx);
  vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValue(ctx);
}

const requisitionLine = {
  productId: 'prod-1', productCode: 'PC-1', productName: 'Widget',
  quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50,
};

describe('Rollback tests — no audit entries on failure', () => {
  let inventoryService: any;
  let procurementService: any;
  let productionService: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    seedProducts();
    seedWarehouses();
    inventoryService = new InventoryService();
    procurementService = new ProcurementService();
    productionService = new ProductionService();
  });

  it('should not create audit entries when transfer approval fails (wrong status)', async () => {
    const transfer = await inventoryService.createTransfer({
      sourceWarehouseId: 'wh-src',
      destinationWarehouseId: 'wh-dst',
      items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1 }],
      notes: 'Test',
    });

    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce({ ...mockAuthCtx, userId: 'user-2' });
    await inventoryService.approveTransfer(transfer.id);

    const auditsBefore = getAuditLogs().length;

    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce({ ...mockAuthCtx, userId: 'user-2' });
    await expect(inventoryService.approveTransfer(transfer.id))
      .rejects.toThrow('Only draft transfers can be approved');

    const auditsAfter = getAuditLogs();
    expect(auditsAfter.length).toBe(auditsBefore);
  });

  it('should not create audit entries when completing a non-approved transfer', async () => {
    const transfer = await inventoryService.createTransfer({
      sourceWarehouseId: 'wh-src',
      destinationWarehouseId: 'wh-dst',
      items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1 }],
      notes: 'Test',
    });

    const auditsBefore = getAuditLogs().length;

    await expect(inventoryService.completeTransfer(transfer.id))
      .rejects.toThrow('Only approved transfers can be completed');

    const auditsAfter = getAuditLogs();
    expect(auditsAfter.length).toBe(auditsBefore);
  });

  it('should not create audit entries when requisition approval fails (wrong status)', async () => {
    actAs('user-2');
    const req = await procurementService.createRequisition({
      department: 'Engineering', items: [{ ...requisitionLine }],
    });
    actAs('user-1');

    const auditsBefore = getAuditLogs().length;

    await expect(procurementService.approveRequisition(req.id))
      .rejects.toThrow('Only submitted requisitions can be approved');

    const auditsAfter = getAuditLogs();
    expect(auditsAfter.length).toBe(auditsBefore);
  });

  it('should not create audit entries when posting a non-existent goods receipt', async () => {
    const auditsBefore = getAuditLogs().length;

    await expect(procurementService.postGoodsReceipt('nonexistent'))
      .rejects.toThrow('Goods receipt not found');

    const auditsAfter = getAuditLogs();
    expect(auditsAfter.length).toBe(auditsBefore);
  });

  it('should not create audit entries when completing production with insufficient stock', async () => {
    const bom = await productionService.createBom({
      productId: 'prod-finished',
      name: 'Assembly',
      version: '1.0',
      items: [{ productId: 'prod-raw', productName: 'Raw', productCode: 'R-001', quantity: 5, unit: 'pcs', unitCost: 0, wastePercentage: 0 }],
    });
    // An order may only be raised against an active BOM (createProductionOrder guard).
    await productionService.activateBom(bom.id);

    const order = await productionService.createProductionOrder({
      productId: 'prod-finished', bomId: bom.id, quantity: 2, createdBy: 'user-1',
      // The production warehouse: components are drawn from it and `startProduction`
      // holds the order's material there, so an order without one cannot start.
      warehouseId: 'wh-1',
    });

    const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
    await productionService.approveProductionOrder(order.id);

    // Enough for the start to take its hold: 5 per unit × 2 units = 10.
    seedStockLevel('prod-raw', 'wh-1', 10);
    await productionService.startProduction(order.id);

    // The hold now makes a shortage visible at START, so the completion-time gate
    // is proved independently: the component is drawn away between the start and
    // the completion, which is what a concurrent transfer or another module's
    // movement looks like. The gate must still stand, and still write nothing.
    seedStockLevel('prod-raw', 'wh-1', 3);

    const auditsBefore = getAuditLogs().length;

    await expect(productionService.completeProduction(order.id, 2, 'wh-1'))
      .rejects.toThrow(/Insufficient available stock/);

    const auditsAfter = getAuditLogs();
    expect(auditsAfter.length).toBe(auditsBefore);
  });
});

describe('Authorization failure tests', () => {
  let inventoryService: any;
  let procurementService: any;
  let productionService: any;
  let salesService: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    vi.mocked(AuthorizationService.requirePermission).mockReset();
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValue(mockAuthCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockReset();
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValue(mockAuthCtx);
    seedProducts();
    inventoryService = new InventoryService();
    procurementService = new ProcurementService();
    productionService = new ProductionService();
    salesService = new SalesService();
  });

  it('should reject inventory:write operations when permission is denied', async () => {
    vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('PERMISSION_DENIED'));

    await expect(inventoryService.createMovement({
      productId: 'prod-1', warehouseId: 'wh-1', movementType: 'in',
      quantity: 5, referenceType: 'test', referenceId: 't-1',
    })).rejects.toThrow('PERMISSION_DENIED');
  });

  it('should reject inventory:transfer operations when permission is denied', async () => {
    vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('PERMISSION_DENIED'));

    await expect(inventoryService.createTransfer({
      sourceWarehouseId: 'wh-src', destinationWarehouseId: 'wh-dst',
      items: [], notes: '',
    })).rejects.toThrow('PERMISSION_DENIED');
  });

  it('should reject procurement:write operations when permission is denied', async () => {
    vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('PERMISSION_DENIED'));

    await expect(procurementService.createRequisition({
      department: 'Engineering', items: [{ ...requisitionLine }],
    })).rejects.toThrow('PERMISSION_DENIED');
  });

  it('should reject procurement:approve operations when permission is denied', async () => {
    actAs('user-2');
    const req = await procurementService.createRequisition({
      department: 'Engineering', items: [{ ...requisitionLine }],
    });
    actAs('user-1');
    await procurementService.submitRequisition(req.id);
    vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('PERMISSION_DENIED'));

    await expect(procurementService.approveRequisition(req.id))
      .rejects.toThrow('PERMISSION_DENIED');
  });

  it('should reject production:write operations when permission is denied', async () => {
    vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('PERMISSION_DENIED'));

    await expect(productionService.createBom({
      productId: 'prod-1', name: 'Test', version: '1.0', items: [],
    })).rejects.toThrow('PERMISSION_DENIED');
  });

  it('should reject production:approve operations when permission is denied', async () => {
    const bom = await productionService.createBom({
      productId: 'prod-1', name: 'Test', version: '1.0',
      items: [{ productId: 'comp-1', productCode: 'C-1', productName: 'Comp', quantity: 1, unit: 'pcs', unitCost: 1 }],
    });
    await productionService.activateBom(bom.id);
    const order = await productionService.createProductionOrder({
      productId: 'prod-1', bomId: bom.id, quantity: 1, createdBy: 'user-1',
    });
    vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('PERMISSION_DENIED'));

    await expect(productionService.approveProductionOrder(order.id))
      .rejects.toThrow('PERMISSION_DENIED');
  });

  it('should reject sales:write operations when permission is denied', async () => {
    vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('PERMISSION_DENIED'));

    await expect(salesService.createQuotation({
      customerId: 'cust-1', validUntil: new Date(), items: [],
      subtotal: 0, tax: 0, total: 0,
    })).rejects.toThrow('PERMISSION_DENIED');
  });

  it('should reject self-approval for requisitions', async () => {
    const req = await procurementService.createRequisition({
      department: 'Engineering', items: [{ ...requisitionLine }],
    });

    await expect(procurementService.approveRequisition(req.id))
      .rejects.toThrow('Cannot approve your own requisition');
  });

  it('should reject self-approval for purchase orders', async () => {
    const po = await procurementService.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [{ ...requisitionLine }],
      subtotal: 50, tax: 0, total: 50,
    });

    await expect(procurementService.approvePurchaseOrder(po.id))
      .rejects.toThrow('Cannot approve your own purchase order');
  });
});
