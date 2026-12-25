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
const { qualityService } = await import('../QualityService');

function seedBase() {
  // A2-iii′: the unit guard compares each BOM line's `unit` against the unit its
  // component is STOCKED in, which it reads from the component's product master.
  // This component is stocked in 'pcs' — matching the BOM line below — so the
  // guard is satisfied and these tests exercise their own subject, not the guard.
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-rm': { id: 'prod-rm', code: 'RM', name: 'Raw', unit: 'pcs', costPrice: 5, unitPrice: 10, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'prod-fg': { id: 'prod-fg', code: 'FG', name: 'Finished', unit: 'pcs', baseUnit: 'pcs', costPrice: 10, unitPrice: 20, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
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
    ).rejects.toThrow(/Quantity limit exceeded/);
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

  it('rejects a scrap quantity larger than the order, and nothing is consumed', async () => {
    // Scrap is the MULTIPLIER on every BOM line (`consumeBasis = produced +
    // scrap`), so an unbounded scrap figure would drain the warehouse and
    // capitalise phantom value into finished goods — and since cancel and
    // short-close both refuse an order that consumed anything, the misstatement
    // could never be unwound.
    await expect(
      service.completeProduction('order-1', 1, 'wh-1', { scrapQuantity: 10000, scrapReason: 'typo' }),
    ).rejects.toThrow(/Quantity limit exceeded/);

    expect(rmQty()).toBe(100);
    expect(fgQty()).toBe(0);
    const order = await service.productionOrders.getById('order-1');
    expect(order!.producedQuantity).toBe(0);
    expect(order!.scrappedQuantity ?? 0).toBe(0);
    expect(order!.totalMaterialCost ?? 0).toBe(0);
  });

  it('rejects scrap that exceeds what is left to account for across completions', async () => {
    // 10 ordered. After 6 good + 1 scrap, only 3 remain to account for — a
    // second completion may take at most 3 of scrap, not another 10.
    await service.completeProduction('order-1', 6, 'wh-1', { scrapQuantity: 1, scrapReason: 'seam split' });
    await expect(
      service.completeProduction('order-1', 1, 'wh-1', { scrapQuantity: 4, scrapReason: 'again' }),
    ).rejects.toThrow(/Quantity limit exceeded/);

    // The refused attempt left the order exactly where the accepted one left it.
    const order = await service.productionOrders.getById('order-1');
    expect(order!.producedQuantity).toBe(6);
    expect(order!.scrappedQuantity).toBe(1);
    expect(rmQty()).toBe(86); // 100 − ((6 + 1) × 2); the refused attempt consumed nothing

    // The remaining 3 can still be worked, exactly — but the order now carries
    // 1 scrapped unit, so it holds 9 GOOD of the 10 ordered and is correctly
    // `partially_completed`, not `completed`. Short-close is what closes it out.
    await service.completeProduction('order-1', 3, 'wh-1', { scrapQuantity: 0 });
    const final = await service.productionOrders.getById('order-1');
    expect(final!.status).toBe('partially_completed');
    expect(final!.producedQuantity).toBe(9);
    expect(final!.scrappedQuantity).toBe(1);
  });

  it('exceeding the plan needs an authorized, reasoned override (decision C)', async () => {
    // 10 ordered. 8 good + 3 scrap = 11 accounted > 10 -> refused by default.
    await expect(
      service.completeProduction('order-1', 8, 'wh-1', { scrapQuantity: 3, scrapReason: 'cracked' }),
    ).rejects.toThrow(/Quantity limit exceeded/);
    expect(rmQty()).toBe(100);
    expect(fgQty()).toBe(0);

    // With a reason (and the mocked production:approve) it proceeds.
    await service.completeProduction('order-1', 8, 'wh-1', {
      scrapQuantity: 3,
      scrapReason: 'cracked',
      overproductionOverride: { reason: 'الدفعة الفعلية أكبر من المخطط' },
    });
    const order = await service.productionOrders.getById('order-1');
    expect(order!.producedQuantity).toBe(8);
    expect(order!.scrappedQuantity).toBe(3);
    expect(rmQty()).toBe(78); // (8 + 3) × 2

    // The reason is recorded in the completion's audit entry.
    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, unknown>[];
    expect(audits.some((a) => JSON.stringify(a).includes('الدفعة الفعلية أكبر من المخطط'))).toBe(true);
  });

  it('an override without a reason is refused', async () => {
    await expect(
      service.completeProduction('order-1', 8, 'wh-1', {
        scrapQuantity: 3,
        scrapReason: 'cracked',
        overproductionOverride: { reason: '   ' },
      }),
    ).rejects.toThrow(/reason is required/);
    expect(rmQty()).toBe(100);
  });

  it('an override by a user without production:approve is refused', async () => {
    const { AuthorizationService } = await import('../AuthorizationService');
    vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(
      new Error('Missing required permission: production:approve'),
    );
    await expect(
      service.completeProduction('order-1', 8, 'wh-1', {
        scrapQuantity: 3,
        scrapReason: 'cracked',
        overproductionOverride: { reason: 'محاولة بدون صلاحية' },
      }),
    ).rejects.toThrow(/production:approve/);
    expect(rmQty()).toBe(100);
  });

  it('short-closes the order AND its open stages in the same commit', async () => {
    // A short-closed order is terminal `completed`, but its stages used to be left
    // `pending` / `in_progress` forever. That made the work-centre queue report
    // phantom open work on a finished order, held `getOrderProgress` permanently
    // below 100%, and — because the stages were non-terminal — left actual time
    // recordable AFTER the order closed and its cost was sealed.
    mockStore.data[COLLECTIONS.PRODUCTION_STAGES] = {
      'st-1': {
        id: 'st-1', productionOrderId: 'order-1', orderNumber: 'WO-1', routingId: 'r-1',
        stepNumber: 1, name: 'Cut', workCenterId: 'wc-1', status: 'in_progress',
        quantityStarted: 0, quantityCompleted: 0, quantityScrapped: 0,
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
      'st-2': {
        id: 'st-2', productionOrderId: 'order-1', orderNumber: 'WO-1', routingId: 'r-1',
        stepNumber: 2, name: 'Pack', workCenterId: 'wc-2', status: 'pending',
        quantityStarted: 0, quantityCompleted: 0, quantityScrapped: 0,
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };

    await service.shortCloseProductionOrder('order-1', 'machine down, remainder abandoned');

    const order = await service.productionOrders.getById('order-1');
    expect(order!.status).toBe('completed');
    expect(order!.shortClosed).toBe(true);

    const stages = mockStore.data[COLLECTIONS.PRODUCTION_STAGES]!;
    // `skipped`, not `completed`: the work was abandoned, not done — and
    // `pending → completed` is refused by the rules on purpose.
    expect(stages['st-1']!.status).toBe('skipped');
    expect(stages['st-2']!.status).toBe('skipped');
  });

  it('refuses to cancel an order that recorded shop-floor time, so the time is not silently dropped', async () => {
    // `hasConsumedOutput` only looks at posted VALUE, so an order that has
    // produced and booked nothing but whose stage carries four hours of labour
    // passed it — and cancel skips every open stage, which removes those hours
    // from `computeLaborCost` with no journal entry and no reversal.
    mockStore.data[COLLECTIONS.PRODUCTION_STAGES] = {
      'st-1': {
        id: 'st-1', productionOrderId: 'order-1', orderNumber: 'WO-1', routingId: 'r-1',
        stepNumber: 1, name: 'Cut', workCenterId: 'wc-1', status: 'in_progress',
        quantityStarted: 0, quantityCompleted: 0, quantityScrapped: 0,
        actualSetupTimeMinutes: 15, actualRunTimeMinutes: 225, downtimeMinutes: 45,
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };

    await expect(service.cancelProductionOrder('order-1')).rejects.toThrow(/work has been recorded/);

    // Refused means untouched: the stage keeps its status AND its recorded time.
    const stage = mockStore.data[COLLECTIONS.PRODUCTION_STAGES]!['st-1']!;
    expect(stage.status).toBe('in_progress');
    expect(stage.actualRunTimeMinutes).toBe(225);
    expect(stage.downtimeMinutes).toBe(45);
    expect((await service.productionOrders.getById('order-1'))!.status).toBe('processing');
  });

  it('short-closes a processing order and blocks further completion', async () => {
    await service.shortCloseProductionOrder('order-1', 'machine down, remainder cancelled');
    const order = await service.productionOrders.getById('order-1');
    expect(order!.status).toBe('completed');
    expect(order!.shortClosed).toBe(true);
    await expect(service.completeProduction('order-1', 1, 'wh-1')).rejects.toThrow(/short-closed|Only processing or partially/);
    await expect(service.shortCloseProductionOrder('order-1', 'again')).rejects.toThrow(/short-closed|processing or partially/);
  });

  it('records an all-scrap completion: materials consumed, no FG received, scrap expensed', async () => {
    await service.completeProduction('order-1', 0, 'wh-1', { scrapQuantity: 2, scrapReason: 'whole batch cracked' });

    const order = await service.productionOrders.getById('order-1');
    expect(order!.producedQuantity).toBe(0);
    expect(order!.scrappedQuantity).toBe(2);
    // Scrap does not count toward the order quantity, so the order stays open
    // (short-close or a later good completion closes it).
    expect(order!.status).toBe('partially_completed');
    // (0 good + 2 scrap) × 2 per unit
    expect(rmQty()).toBe(96);
    // Nothing was received into finished goods, and no FG value was capitalised.
    expect(fgQty()).toBe(0);
    expect(order!.totalProductionCost ?? 0).toBe(0);
    expect(order!.totalMaterialCost ?? 0).toBeGreaterThan(0);

    const journals = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, unknown>[];
    const types = journals.map((j) => String(j.sourceDocumentType));
    expect(types).toContain('production_scrap');
    expect(types).not.toContain('finished_goods_receipt');
  });

  it('decrements the lot in recipe units, not stock units', async () => {
    // BOM line authored in grams against a kg-stocked component: the stock
    // draw is scaled (factor 0.001), the lot's issued weights are not.
    mockStore.data[COLLECTIONS.PRODUCTS]!['prod-rm'] = {
      id: 'prod-rm', code: 'RM', name: 'Raw', unit: 'kg', baseUnit: 'kg',
      costPrice: 5, unitPrice: 10, isActive: true,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    };
    mockStore.data[COLLECTIONS.BOMS]!['bom-1'] = {
      id: 'bom-1', productId: 'prod-fg', name: 'BOM', version: '1', status: 'active',
      items: [{ productId: 'prod-rm', productCode: 'RM', productName: 'Raw', quantity: 2, unit: 'g', unitCost: 5 }],
      totalCost: 10, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    };
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!['order-1'] = {
      id: 'order-1', orderNumber: 'WO-1', productId: 'prod-fg', bomId: 'bom-1', lotId: 'lot-1',
      quantity: 10, producedQuantity: 0, status: 'processing', createdBy: 'u',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    };
    mockStore.data[COLLECTIONS.PRODUCTION_LOTS] = {
      'lot-1': {
        id: 'lot-1', lotNumber: 'L-1', name: 'Lot', status: 'in_progress',
        plannedQuantities: [{ productId: 'prod-rm', productName: 'Raw', unit: 'g', quantity: 20 }],
        issuedQuantities: [{ productId: 'prod-rm', productName: 'Raw', unit: 'g', quantity: 20 }],
        totalOrderQuantity: 10, orderCount: 1, productionOrderIds: ['order-1'],
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };

    await service.completeProduction('order-1', 6, 'wh-1');

    // Stock is drawn in kg: 2 g × 6 × 0.001 = 0.012 kg.
    expect(rmQty()).toBeCloseTo(99.988, 6);
    // The lot is tracked in grams: 20 − (2 × 6) = 8, not 20 − 0.012.
    const lot = mockStore.data[COLLECTIONS.PRODUCTION_LOTS]!['lot-1'] as Record<string, unknown>;
    const issued = lot.issuedQuantities as Array<{ quantity: number }>;
    expect(issued[0]!.quantity).toBeCloseTo(8, 6);
  });

  // ── Finished-goods quality gate ──────────────────────────────────────────
  describe('finished-goods quality gate', () => {
    function seedFinalPlan(overrides: Record<string, unknown> = {}) {
      const col = COLLECTIONS.INSPECTION_PLANS;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col]!['plan-1'] = {
        id: 'plan-1', planNumber: 'IP-0001', name: 'فحص نهائي', productId: 'prod-fg',
        inspectionType: 'final', checks: [{ parameter: 'الأبعاد', expectedValue: '±0.1', required: true }],
        samplingMethod: 'full', samplingValue: 100, isActive: true, createdBy: 'u',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
        ...overrides,
      };
    }
    const fgLevel = () =>
      Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] ?? {})
        .find((l) => (l as Record<string, unknown>).productId === 'prod-fg') as Record<string, any> | undefined;
    const inspections = () =>
      Object.values(mockStore.data[COLLECTIONS.QUALITY_INSPECTIONS] ?? {}) as Record<string, any>[];
    /**
     * The harness clock is frozen at `mockTimestamp`, while the auto-created
     * inspection is scheduled at the real completion instant. Align the stored
     * date so `startInspection`'s date guard tests logic rather than the
     * mismatch between the frozen mock clock and the wall clock.
     */
    function alignScheduledDate(inspectionId: string) {
      mockStore.data[COLLECTIONS.QUALITY_INSPECTIONS]![inspectionId]!.scheduledDate = mockTimestamp;
    }

    it('receives output into quarantine and creates one inspection when a final plan exists', async () => {
      seedFinalPlan();

      await service.completeProduction('order-1', 6, 'wh-1');

      expect(fgLevel()).toMatchObject({ quantity: 6, quarantinedQuantity: 6, availableQuantity: 0 });
      expect(inspections()).toHaveLength(1);
      expect(inspections()[0]).toMatchObject({
        inspectionType: 'final',
        referenceType: 'production_order',
        referenceId: 'order-1',
        inspectedQuantity: 6,
        qualityHoldQuantity: 6,
        qualityHoldReleasedQuantity: 0,
        status: 'scheduled',
      });
    });

    it('keeps the old behaviour (available immediately, no inspection) without a plan', async () => {
      await service.completeProduction('order-1', 6, 'wh-1');

      expect(fgLevel()).toMatchObject({ quantity: 6, availableQuantity: 6 });
      expect(fgLevel()!.quarantinedQuantity ?? 0).toBe(0);
      expect(inspections()).toHaveLength(0);
    });

    it('releases only the accepted quantity after a conditional usage decision', async () => {
      seedFinalPlan();
      await service.completeProduction('order-1', 6, 'wh-1');
      const inspection = inspections()[0]!;
      alignScheduledDate(inspection.id);

      await qualityService.startInspection(inspection.id);
      await qualityService.completeInspection(inspection.id, 'conditional', [], 4, 2, 0);
      // A conditional decision does not auto-release anything.
      expect(fgLevel()).toMatchObject({ quarantinedQuantity: 6, availableQuantity: 0 });

      await expect(qualityService.releaseInspectionStock(inspection.id, NaN)).rejects.toThrow(/finite non-negative/);
      await expect(qualityService.releaseInspectionStock(inspection.id, -1)).rejects.toThrow(/finite non-negative/);
      await qualityService.releaseInspectionStock(inspection.id, 2);
      expect(fgLevel()).toMatchObject({ quarantinedQuantity: 4, availableQuantity: 2 });
      await qualityService.releaseInspectionStock(inspection.id, 2);

      expect(fgLevel()).toMatchObject({ quantity: 6, quarantinedQuantity: 2, availableQuantity: 4 });
      expect((await qualityService.getInspectionById(inspection.id))!.qualityHoldReleasedQuantity).toBe(4);
      await qualityService.releaseInspectionStock(inspection.id, 4);
      await qualityService.releaseInspectionStock(inspection.id);
      expect(fgLevel()).toMatchObject({ quarantinedQuantity: 2, availableQuantity: 4 });
      expect((await qualityService.getInspectionById(inspection.id))!.qualityHoldReleasedQuantity).toBe(4);
    });

    it('releases the whole remaining hold after a passing decision', async () => {
      seedFinalPlan();
      await service.completeProduction('order-1', 6, 'wh-1');
      const inspection = inspections()[0]!;
      alignScheduledDate(inspection.id);

      await qualityService.startInspection(inspection.id);
      await qualityService.completeInspection(inspection.id, 'pass', [], 6, 0, 0);

      expect(fgLevel()).toMatchObject({ quantity: 6, quarantinedQuantity: 0, availableQuantity: 6 });
    });

    it('keeps rejected quantities quarantined', async () => {
      seedFinalPlan();
      await service.completeProduction('order-1', 6, 'wh-1');
      const inspection = inspections()[0]!;
      alignScheduledDate(inspection.id);

      await qualityService.startInspection(inspection.id);
      await qualityService.completeInspection(inspection.id, 'fail', [], 0, 6, 0);

      await expect(qualityService.releaseInspectionStock(inspection.id)).rejects.toThrow(/passing/);
      expect(fgLevel()).toMatchObject({ quarantinedQuantity: 6, availableQuantity: 0 });
    });

    it('a repeated submission with the same key posts no second receipt or inspection', async () => {
      seedFinalPlan();

      await service.completeProduction('order-1', 3, 'wh-1', { completionKey: 'submit-1' });
      await service.completeProduction('order-1', 3, 'wh-1', { completionKey: 'submit-1' });

      expect(fgLevel()!.quantity).toBe(3);
      expect(inspections()).toHaveLength(1);

      // A NEW submission is a new batch: accepted and inspected.
      await service.completeProduction('order-1', 3, 'wh-1', { completionKey: 'submit-2' });
      expect(fgLevel()!.quantity).toBe(6);
      expect(inspections()).toHaveLength(2);
    });
  });
});
