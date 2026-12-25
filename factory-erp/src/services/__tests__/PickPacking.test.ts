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
  permissions: ['sales:write', 'sales:approve', 'inventory:write', 'accounting:write', 'accounting:post'] as any,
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

const { SalesService } = await import('../SalesService');

function seedBase() {
  mockStore.data[COLLECTIONS.CUSTOMERS] = {
    'cust-1': { id: 'cust-1', name: 'Customer', code: 'CUST-1', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-ar': { id: 'acc-ar', code: '1130', name: 'AR', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-rev': { id: 'acc-rev', code: '4100', name: 'Revenue', accountType: 'revenue', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-cogs': { id: 'acc-cogs', code: '5100', name: 'COGS', accountType: 'expense', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', autoPostEnabled: true,
      defaultReceivablesAccountId: 'acc-ar', defaultRevenueAccountId: 'acc-rev',
      defaultCostOfGoodsSoldAccountId: 'acc-cogs', defaultInventoryAccountId: 'acc-inv',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  const s = new Date('2026-01-01'); const e = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': { id: 'fp-1', status: 'open', startDate: { toDate: () => s, valueOf: () => s.getTime() }, endDate: { toDate: () => e, valueOf: () => e.getTime() }, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', code: 'PC-1', name: 'Widget', unit: 'pcs', costPrice: 40, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.SALES_ORDERS] = {
    'so-1': {
      id: 'so-1', soNumber: 'SO-1', customerId: 'cust-1', status: 'approved',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
      subtotal: 1000, tax: 0, total: 1000, orderedBy: 'u', warehouseId: 'wh-1',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
    'sl-1': {
      id: 'sl-1', productId: 'prod-1', warehouseId: 'wh-1', productName: 'Widget', productCode: 'PC-1',
      quantity: 10, reservedQuantity: 0, availableQuantity: 10, quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

const delLine = (qty: number) => ({
  productId: 'prod-1', productCode: 'PC-1', productName: 'Widget',
  quantity: qty, unit: 'pcs', unitPrice: 100, totalPrice: qty * 100,
});

describe('pick/packing workflow', () => {
  let service: SalesService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new SalesService();
  });

  it('auto-creates a draft pick list mirroring delivery lines', async () => {
    const del = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(10)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const picks = await service.getPickListsByDelivery(del.id);
    expect(picks).toHaveLength(1);
    expect(picks[0]!.status).toBe('draft');
    expect(picks[0]!.pickNumber).toMatch(/^PCK-/);
    expect(picks[0]!.lines).toMatchObject([{ productId: 'prod-1', requiredQty: 10, pickedQty: 0 }]);
  });

  it('records a pick against the exact line when a product repeats', async () => {
    const del = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(4), delLine(6)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(del.id);
    expect(pick!.lines).toHaveLength(2);
    // Without a line index the pick is ambiguous and refused.
    await expect(service.pickLine(pick!.id, 'prod-1', 4)).rejects.toThrow(/line index is required/);
    await service.pickLine(pick!.id, 'prod-1', 4, { lineIndex: 0 });
    const fresh = await service.pickLists.getById(pick!.id);
    expect(fresh!.lines[0]!.pickedQty).toBe(4);
    expect(fresh!.lines[1]!.pickedQty).toBe(0);
  });

  it('blocks completion while the pick list is open, then completes after pack', async () => {
    const del = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(10)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    await expect(service.completeDelivery(del.id)).rejects.toThrow(/must be packed/);

    const [pick] = await service.getPickListsByDelivery(del.id);
    await service.pickLine(pick!.id, 'prod-1', 6);
    // Still open → still blocked
    await expect(service.completeDelivery(del.id)).rejects.toThrow(/must be packed/);
    await service.pickLine(pick!.id, 'prod-1', 4);
    await service.packPickList(pick!.id);

    await service.completeDelivery(del.id);
    expect((await service.deliveries.getById(del.id))!.status).toBe('completed');
    expect((await service.pickLists.getById(pick!.id))!.status).toBe('completed');
    // Stock decremented exactly once (picking itself moves nothing)
    expect((mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] as Record<string, unknown>).quantity).toBe(0);
    // Second completion rejected (no double decrement)
    await expect(service.completeDelivery(del.id)).rejects.toThrow(/pending or shipped/);
    expect((mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] as Record<string, unknown>).quantity).toBe(0);
  });

  it('rejects over-required, over-on-hand, and unknown-product picks', async () => {
    const del = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(10)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(del.id);
    await expect(service.pickLine(pick!.id, 'prod-1', 11)).rejects.toThrow(/exceeds required/);
    await expect(service.pickLine(pick!.id, 'prod-x', 1)).rejects.toThrow(/not on pick list/);
    // On-hand is 10: pick 6 + 5 would exceed required first; shrink stock to prove on-hand guard
    mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] = {
      ...(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] as object), quantity: 4, availableQuantity: 4,
    };
    await expect(service.pickLine(pick!.id, 'prod-1', 5)).rejects.toThrow(/on-hand/);
  });

  it('supports partial packs with audited shortfall, and empty-pack rejection', async () => {
    const del = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(10)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(del.id);
    await expect(service.packPickList(pick!.id)).rejects.toThrow(/empty pick list/);
    await service.pickLine(pick!.id, 'prod-1', 6);
    await service.packPickList(pick!.id);
    expect((await service.pickLists.getById(pick!.id))!.status).toBe('packed');
    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
    const packed = audits.find((a) => (a as Record<string, unknown>).action === 'PICK_PACKED');
    expect(posted(packed)).toBe(true);

    function posted(a: unknown) { return !!a; }
  });

  it('pick detail shows on-hand, bins, and FEFO lots', async () => {
    mockStore.data[COLLECTIONS.STOCK_BIN_BALANCES] = {
      'prod-1_bin-a': { id: 'prod-1_bin-a', productId: 'prod-1', warehouseId: 'wh-1', binId: 'bin-a', zoneId: 'z', quantity: 6, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    const now = Date.now();
    mockStore.data[COLLECTIONS.STOCK_LOTS] = {
      'lot-early': {
        id: 'lot-early', lotNumber: 'L-E', productId: 'prod-1', warehouseId: 'wh-1',
        quantity: 4, reservedQuantity: 0, availableQuantity: 4, status: 'active', qualityStatus: 'passed',
        expiryDate: { toDate: () => new Date(now + 5 * 86_400_000) },
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
      'lot-late': {
        id: 'lot-late', lotNumber: 'L-L', productId: 'prod-1', warehouseId: 'wh-1',
        quantity: 4, reservedQuantity: 0, availableQuantity: 4, status: 'active', qualityStatus: 'passed',
        expiryDate: { toDate: () => new Date(now + 50 * 86_400_000) },
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    mockStore.data[COLLECTIONS.SERIAL_NUMBERS] = {
      'serial-1': {
        id: 'serial-1', serialNumber: 'SN-1', productId: 'prod-1', warehouseId: 'wh-1',
        status: 'in_stock', qualityStatus: 'passed', createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const del = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(10)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(del.id);
    const detail = await service.getPickListDetail(pick!.id);
    expect(detail.lines[0]!.onHand).toBe(10);
    expect(detail.lines[0]!.bins).toMatchObject([{ binId: 'bin-a', quantity: 6 }]);
    expect(detail.lines[0]!.fefoLots.map((l) => l.lotNumber)).toEqual(['L-E', 'L-L']);
    expect(detail.lines[0]!.selectedLots).toEqual([]);
    expect(detail.lines[0]!.serials).toMatchObject([{ serialNumberId: 'serial-1', serialNumber: 'SN-1', available: true }]);
    // The healthy path still reports every figure as available, so the new
    // unavailability flags cannot silently disable the pickers.
    expect(detail.lines[0]!.stockAvailable).toBe(true);
    expect(detail.lines[0]!.binsAvailable).toBe(true);
    expect(detail.lines[0]!.lotsAvailable).toBe(true);
    expect(detail.lines[0]!.serialsAvailable).toBe(true);
  });

  /*
    H1. Every enrichment read used to be `.catch(() => …)`-swallowed into a real
    value. Because a rejection became a VALUE, `Promise.all` resolved, the
    query reported SUCCESS, and `onHand` was coerced to 0 — so the pick page told
    the operator the product has no stock because a read failed.
  */
  it('reports a failed stock read as unavailable, never as zero', async () => {
    const del = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(10)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(del.id);
    vi.spyOn(service.stockLevels, 'getById').mockRejectedValueOnce(new Error('unavailable'));

    const detail = await service.getPickListDetail(pick!.id);

    expect(detail.lines[0]!.stockAvailable).toBe(false);
    expect(detail.lines[0]!.onHand).toBeNull();
    // The pick list itself still resolved: only the enrichment read failed.
    expect(detail.pick.id).toBe(pick!.id);
  });

  it('reports failed bin/lot/serial reads without inventing empty results', async () => {
    const del = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(10)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(del.id);

    vi.spyOn(service.binBalances, 'query').mockRejectedValueOnce(new Error('unavailable'));
    const { lotService } = await import('../LotService');
    const { serialNumberService } = await import('../SerialNumberService');
    vi.spyOn(lotService, 'getLotsByProduct').mockRejectedValueOnce(new Error('unavailable'));
    vi.spyOn(serialNumberService, 'getSerialNumbersByProduct').mockRejectedValueOnce(new Error('unavailable'));

    const detail = await service.getPickListDetail(pick!.id);

    expect(detail.lines[0]!.binsAvailable).toBe(false);
    expect(detail.lines[0]!.lotsAvailable).toBe(false);
    expect(detail.lines[0]!.serialsAvailable).toBe(false);
    // The stock read succeeded, so its figure is still trustworthy.
    expect(detail.lines[0]!.stockAvailable).toBe(true);
    expect(detail.lines[0]!.onHand).toBe(10);
  });

  it('treats a stock level that does not exist as a known zero, not as unknown', async () => {
    const del = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(10)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(del.id);
    vi.spyOn(service.stockLevels, 'getById').mockResolvedValueOnce(null as never);

    const detail = await service.getPickListDetail(pick!.id);

    // The read SUCCEEDED and returned no document — that genuinely is zero, and
    // must stay distinguishable from a read that never came back.
    expect(detail.lines[0]!.stockAvailable).toBe(true);
    expect(detail.lines[0]!.onHand).toBe(0);
  });

  it('accumulates split lot allocations and consumes every selected lot', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] = {
      ...(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] as object),
      quantity: 5,
      availableQuantity: 5,
    };
    mockStore.data[COLLECTIONS.STOCK_LOTS] = {
      'lot-a': {
        id: 'lot-a', lotNumber: 'L-A', productId: 'prod-1', warehouseId: 'wh-1',
        quantity: 2, reservedQuantity: 0, availableQuantity: 2, status: 'active', qualityStatus: 'passed',
      },
      'lot-b': {
        id: 'lot-b', lotNumber: 'L-B', productId: 'prod-1', warehouseId: 'wh-1',
        quantity: 3, reservedQuantity: 0, availableQuantity: 3, status: 'active', qualityStatus: 'passed',
      },
    };
    const delivery = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(5)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(delivery.id);
    await service.pickLine(pick!.id, 'prod-1', 2, { lotId: 'lot-a' });
    await service.pickLine(pick!.id, 'prod-1', 3, { lotId: 'lot-b' });

    const detail = await service.getPickListDetail(pick!.id);
    expect(detail.lines[0]!.line.pickedQty).toBe(5);
    expect(detail.lines[0]!.line.lotId).toBe('lot-b');
    expect(detail.lines[0]!.line.lotAllocations).toEqual([
      { lotId: 'lot-a', quantity: 2 },
      { lotId: 'lot-b', quantity: 3 },
    ]);
    expect(detail.lines[0]!.selectedLots).toEqual([
      { lotId: 'lot-a', lotNumber: 'L-A', quantity: 2 },
      { lotId: 'lot-b', lotNumber: 'L-B', quantity: 3 },
    ]);

    await service.packPickList(pick!.id);
    await service.completeDelivery(delivery.id);

    expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-a']!.quantity).toBe(0);
    expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-b']!.quantity).toBe(0);
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1']!.quantity).toBe(0);
  });

  it('validates each lot allocation against that lot cumulative quantity', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] = {
      ...(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] as object),
      quantity: 3,
      availableQuantity: 3,
    };
    mockStore.data[COLLECTIONS.STOCK_LOTS] = {
      'lot-a': {
        id: 'lot-a', lotNumber: 'L-A', productId: 'prod-1', warehouseId: 'wh-1',
        quantity: 2, reservedQuantity: 0, availableQuantity: 2, status: 'active', qualityStatus: 'passed',
      },
    };
    const delivery = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(3)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(delivery.id);
    await service.pickLine(pick!.id, 'prod-1', 2, { lotId: 'lot-a' });
    await expect(service.pickLine(pick!.id, 'prod-1', 1, { lotId: 'lot-a' })).rejects.toThrow(/available quantity/i);

    const line = (await service.pickLists.getById(pick!.id))!.lines[0]!;
    expect(line.pickedQty).toBe(2);
    expect(line.lotAllocations).toEqual([{ lotId: 'lot-a', quantity: 2 }]);
  });

  it('accumulates two distinct serials for a multi-unit delivery', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] = {
      ...(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] as object),
      quantity: 2,
      availableQuantity: 2,
    };
    mockStore.data[COLLECTIONS.SERIAL_NUMBERS] = {
      'serial-1': {
        id: 'serial-1', serialNumber: 'SN-1', productId: 'prod-1', warehouseId: 'wh-1',
        status: 'in_stock', qualityStatus: 'passed',
      },
      'serial-2': {
        id: 'serial-2', serialNumber: 'SN-2', productId: 'prod-1', warehouseId: 'wh-1',
        status: 'in_stock', qualityStatus: 'passed',
      },
    };
    const delivery = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(2)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(delivery.id);
    await service.pickLine(pick!.id, 'prod-1', 1, { serialNumberId: 'serial-1' });
    await expect(service.pickLine(pick!.id, 'prod-1', 1, { serialNumberId: 'serial-1' })).rejects.toThrow(/already been selected/i);
    await service.pickLine(pick!.id, 'prod-1', 1, { serialNumberId: 'serial-2' });

    const line = (await service.pickLists.getById(pick!.id))!.lines[0]!;
    expect(line.pickedQty).toBe(2);
    expect(line.serialNumberIds).toEqual(['serial-1', 'serial-2']);

    await service.packPickList(pick!.id);
    await service.completeDelivery(delivery.id);

    expect(mockStore.data[COLLECTIONS.SERIAL_NUMBERS]!['serial-1']!.status).toBe('shipped');
    expect(mockStore.data[COLLECTIONS.SERIAL_NUMBERS]!['serial-2']!.status).toBe('shipped');
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1']!.quantity).toBe(0);
  });

  it('consumes a legacy lotId and pickedQty without lotAllocations', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] = {
      ...(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] as object),
      quantity: 2,
      availableQuantity: 2,
    };
    mockStore.data[COLLECTIONS.STOCK_LOTS] = {
      'lot-legacy': {
        id: 'lot-legacy', lotNumber: 'L-LEGACY', productId: 'prod-1', warehouseId: 'wh-1',
        quantity: 2, reservedQuantity: 0, availableQuantity: 2, status: 'active', qualityStatus: 'passed',
      },
    };
    const delivery = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(2)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(delivery.id);
    const line = mockStore.data[COLLECTIONS.PICK_LISTS]![pick!.id]!.lines[0]!;
    line.lotId = 'lot-legacy';
    line.pickedQty = 2;
    await service.packPickList(pick!.id);
    await service.completeDelivery(delivery.id);

    expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-legacy']!.quantity).toBe(0);
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1']!.quantity).toBe(0);
  });

  it('legacy deliveries without pick lists still complete (no stranding)', async () => {
    mockStore.data[COLLECTIONS.DELIVERIES] = {
      'del-old': {
        id: 'del-old', deliveryNumber: 'DLV-OLD', salesOrderId: 'so-1', customerId: 'cust-1',
        status: 'pending',
        items: [delLine(2)], deliveredBy: 'u', warehouseId: 'wh-1',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    await service.completeDelivery('del-old');
    expect((await service.deliveries.getById('del-old'))!.status).toBe('completed');
  });

  it('cancelled picks cannot be used', async () => {
    const del = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(10)], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const [pick] = await service.getPickListsByDelivery(del.id);
    await service.cancelPickList(pick!.id);
    await expect(service.pickLine(pick!.id, 'prod-1', 1)).rejects.toThrow(/draft or picking/);
    await expect(service.packPickList(pick!.id)).rejects.toThrow(/draft or picking/);
    await expect(service.cancelPickList(pick!.id)).rejects.toThrow(/already-cancelled/);
  });
});
