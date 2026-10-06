import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['production:write', 'production:approve', 'inventory:write', 'accounting:write', 'accounting:post'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  function genId() { mockStore.docCounter++; return `mock-${mockStore.docCounter}`; }
  function matches(v: Record<string, unknown>, cs: { field: string; op: string; value: unknown }[]) {
    for (const c of cs) {
      if (c.op === '==') { if (v[c.field] !== c.value) return false; }
      else if (c.op === 'in') { if (!(c.value as unknown[]).includes(v[c.field])) return false; }
    }
    return true;
  }
  return {
    collection: (_db: unknown, name: string) => { if (!mockStore.data[name]) mockStore.data[name] = {}; return { id: name, col: name, collectionName: name }; },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) { const ref = first as { collectionName?: string; id: string }; return { col: ref.collectionName ?? ref.id, id: genId() }; }
      if (third === undefined) return { col: second }; return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>; const colName = (qObj.col as string) || (qObj.collectionName as string);
      const cs = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName]; if (!colData) return { docs: [], size: 0, forEach: () => {} };
      let entries = Object.entries(colData); if (cs.length) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, cs));
      const docs = entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } }));
      return { docs, size: docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId(); if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}), setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => { const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined }; return { id: ref.id, exists: () => true, data: () => ({ ...d }) }; },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } },
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      }; return cb(txn);
    }),
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = []; return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; }); },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } }); },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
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

const { ProductionService } = await import('../ProductionService');

function seedBase() {
  // A2-iii′: the unit guard compares each BOM line's `unit` against the unit its
  // component is STOCKED in, which it reads from the component's product master.
  // This component is stocked in 'pcs' — matching the BOM line below — so the
  // guard is satisfied and these tests exercise their own subject, not the guard.
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-rm': { id: 'prod-rm', code: 'RM', name: 'Raw', unit: 'pcs', costPrice: 5, unitPrice: 10, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.BOMS] = {
    'bom-1': {
      id: 'bom-1', productId: 'prod-fg', name: 'BOM', version: '1', status: 'active',
      items: [{ productId: 'prod-rm', productCode: 'RM', productName: 'Raw', quantity: 2, unit: 'pcs', unitCost: 5 }],
      totalCost: 10, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
    'order-1': {
      id: 'order-1', orderNumber: 'WO-1', productId: 'prod-fg', bomId: 'bom-1',
      quantity: 10, producedQuantity: 0, status: 'processing', createdBy: 'u',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
    'sl-rm': {
      id: 'sl-rm', productId: 'prod-rm', warehouseId: 'wh-1', productName: 'Raw', productCode: 'RM',
      quantity: 100, reservedQuantity: 0, availableQuantity: 100,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

function rmQty() {
  return (mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-rm'] as Record<string, unknown>).quantity as number;
}

function fgQty(): number {
  const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] ?? {}) as Record<string, unknown>[];
  const fg = levels.find((l) => l.productId === 'prod-fg');
  return (fg?.quantity as number) ?? 0;
}

describe('production scrap + partial completion', () => {
  let service: ProductionService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new ProductionService();
  });

  it('completes partially then finally, consuming materials per completion', async () => {
    await service.completeProduction('order-1', 6, 'wh-1');
    let order = await service.productionOrders.getById('order-1');
    expect(order!.status).toBe('partially_completed');
    expect(order!.producedQuantity).toBe(6);
    expect(rmQty()).toBe(88); // 6 × 2
    expect(fgQty()).toBe(6);

    await service.completeProduction('order-1', 4, 'wh-1');
    order = await service.productionOrders.getById('order-1');
    expect(order!.status).toBe('completed');
    expect(order!.producedQuantity).toBe(10);
    expect(rmQty()).toBe(80);
    expect(fgQty()).toBe(10);
  });

  it('records scrap with reason: materials for good+scrap, FG for good only', async () => {
    await service.completeProduction('order-1', 8, 'wh-1', { scrapQuantity: 2, scrapReason: 'cracked housing' });
    const order = await service.productionOrders.getById('order-1');
    expect(order!.scrappedQuantity).toBe(2);
    expect(order!.producedQuantity).toBe(8);
    expect(rmQty()).toBe(80); // (8 + 2) × 2
    expect(fgQty()).toBe(8);
    await expect(
      service.completeProduction('order-1', 3, 'wh-1', { scrapQuantity: 1, scrapReason: 'x' }),
    ).rejects.toThrow(/Over-production/);
  });

  it('requires a scrap reason and rejects over-production and double completion', async () => {
    await expect(service.completeProduction('order-1', 5, 'wh-1', { scrapQuantity: 1 })).rejects.toThrow(/scrap reason/);
    await service.completeProduction('order-1', 10, 'wh-1');
    expect((await service.productionOrders.getById('order-1'))!.status).toBe('completed');
    await expect(service.completeProduction('order-1', 1, 'wh-1')).rejects.toThrow(/Only processing or partially completed/);
    expect(rmQty()).toBe(80); // unchanged by the rejected attempts
    expect(fgQty()).toBe(10);
  });

  it('records rework without touching produced quantity or FG', async () => {
    await service.completeProduction('order-1', 10, 'wh-1', { reworkQuantity: 2, reworkNotes: 'repaint' });
    const order = await service.productionOrders.getById('order-1');
    expect(order!.producedQuantity).toBe(10);
    expect(order!.reworkQuantity).toBe(2);
    expect(order!.reworkNotes).toBe('repaint');
    expect(rmQty()).toBe(80); // rework consumes nothing automatically
    expect(fgQty()).toBe(10);
  });

  it('short-closes a processing order and blocks further completion', async () => {
    await service.shortCloseProductionOrder('order-1', 'machine down, remainder cancelled');
    const order = await service.productionOrders.getById('order-1');
    expect(order!.status).toBe('completed');
    expect(order!.shortClosed).toBe(true);
    await expect(service.completeProduction('order-1', 1, 'wh-1')).rejects.toThrow(/short-closed|Only processing or partially/);
    await expect(service.shortCloseProductionOrder('order-1', 'again')).rejects.toThrow(/short-closed|processing or partially/);
  });
});
