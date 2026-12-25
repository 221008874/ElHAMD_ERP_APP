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
  permissions: ['procurement:write', 'procurement:approve', 'inventory:write', 'accounting:write', 'accounting:post', 'quality:write'] as any,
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

const { AuthorizationService } = await import('../AuthorizationService');
const { ProcurementService } = await import('../ProcurementService');

const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };

function seedBase() {
  mockStore.data[COLLECTIONS.WAREHOUSES] = {
    'wh-1': { id: 'wh-1', name: 'Main WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.SUPPLIERS] = {
    'sup-1': { id: 'sup-1', name: 'Supplier', code: 'SUP-1', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', code: 'prod-1', name: 'prod-1', unit: 'pcs', baseUnit: 'pcs', unitPrice: 100, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'prod-2': { id: 'prod-2', code: 'prod-2', name: 'prod-2', unit: 'pcs', baseUnit: 'pcs', unitPrice: 100, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', accountType: 'asset', allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-ap': { id: 'acc-ap', code: '2110', name: 'AP', accountType: 'liability', allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', autoPostEnabled: true,
      defaultInventoryAccountId: 'acc-inv', defaultPayablesAccountId: 'acc-ap',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  const s = new Date('2026-01-01'); const e = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': { id: 'fp-1', status: 'open', startDate: { toDate: () => s, valueOf: () => s.getTime() }, endDate: { toDate: () => e, valueOf: () => e.getTime() }, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

const line = (productId: string, qty: number, price: number) => ({
  productId, productCode: productId, productName: productId, quantity: qty, unit: 'pcs', unitPrice: price, totalPrice: qty * price,
});

async function setupSentPo(service: ProcurementService) {
  const po = await service.createPurchaseOrder({
    supplierId: 'sup-1',
    items: [line('prod-1', 10, 100), line('prod-2', 5, 100)],
    subtotal: 1500, tax: 0, total: 1500,
  });
  vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
  vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approver);
  await service.approvePurchaseOrder(po.id);
  await service.sendPurchaseOrder(po.id);
  return po;
}

function jesOf(type: string) {
  return Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}).filter(
    (j) => (j as Record<string, unknown>).sourceDocumentType === type,
  ) as unknown as Array<{ lines: Array<{ accountId: string; debit: number; credit: number }> }>;
}

describe('landed cost on GR', () => {
  let service: ProcurementService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new ProcurementService();
  });

  it('allocates by value and by quantity with exact totals', () => {
    const items = [line('a', 10, 100), line('b', 5, 100)]; // values 1000 / 500
    const byValue = ProcurementService.allocateLandedCost(items, [{ amount: 150 }], 'by_value');
    expect(byValue.get('a')).toBe(100);
    expect(byValue.get('b')).toBe(50);
    const byQty = ProcurementService.allocateLandedCost(items, [{ amount: 90 }], 'by_quantity');
    expect(byQty.get('a')).toBe(60);
    expect(byQty.get('b')).toBe(30);
    // Dust reconciliation: shares always sum to the charge total
    const odd = ProcurementService.allocateLandedCost(
      [line('a', 1, 10), line('b', 1, 10), line('c', 1, 10)], [{ amount: 100 }], 'by_value',
    );
    const sum = [...odd.values()].reduce((s, v) => s + v, 0);
    expect(Math.abs(sum - 100)).toBeLessThan(0.005);
  });

  it('posts inventory loaded with landed cost and freezes the allocation', async () => {
    const po = await setupSentPo(service);
    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'u',
      items: [line('prod-1', 10, 100), line('prod-2', 5, 100)],
      landedCosts: [{ type: 'freight', amount: 150 }],
      landedCostAllocation: 'by_value',
    });
    await service.postGoodsReceipt(gr.id);

    const stored = await service.goodsReceipts.getById(gr.id);
    expect(stored!.status).toBe('posted');
    expect(stored!.landedAllocation).toEqual([
      { productId: 'prod-1', amount: 100 },
      { productId: 'prod-2', amount: 50 },
    ]);
    // Original lines immutable
    expect(stored!.items).toMatchObject([
      { productId: 'prod-1', totalPrice: 1000 },
      { productId: 'prod-2', totalPrice: 500 },
    ]);

    const jes = jesOf('purchase_receipt');
    expect(jes).toHaveLength(1);
    const inv = jes[0]!.lines.filter((l) => l.accountId === 'acc-inv').reduce((s, l) => s + l.debit, 0);
    const ap = jes[0]!.lines.filter((l) => l.accountId === 'acc-ap').reduce((s, l) => s + l.credit, 0);
    expect(inv).toBe(1650); // 1500 lines + 150 landed
    expect(ap).toBe(1650);
  });

  it('return restores inventory at loaded cost', async () => {
    const po = await setupSentPo(service);
    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'u',
      items: [line('prod-1', 10, 100)],
      landedCosts: [{ type: 'customs', amount: 100 }],
    });
    await service.postGoodsReceipt(gr.id);

    // Loaded unit = (1000 + 100) / 10 = 110; return 5 → 550
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [line('prod-1', 5, 100)], reason: 'damaged',
    });
    await service.postPurchaseReturn(ret.id);

    const jes = jesOf('purchase_return');
    expect(jes).toHaveLength(1);
    expect(jes[0]!.lines.find((l) => l.accountId === 'acc-inv')!.credit).toBe(550);
    expect(jes[0]!.lines.find((l) => l.accountId === 'acc-ap')!.debit).toBe(550);
  });

  it('legacy GRs without landed costs post unchanged', async () => {
    const po = await setupSentPo(service);
    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'u',
      items: [line('prod-1', 10, 100)],
    });
    await service.postGoodsReceipt(gr.id);
    const jes = jesOf('purchase_receipt');
    const inv = jes[0]!.lines.filter((l) => l.accountId === 'acc-inv').reduce((s, l) => s + l.debit, 0);
    expect(inv).toBe(1000);
  });

  it('rejects invalid landed charges', async () => {
    const po = await setupSentPo(service);
    await expect(service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'u',
      items: [line('prod-1', 1, 100)],
      landedCosts: [{ type: 'freight', amount: -5 }],
    })).rejects.toThrow(/non-negative/);
    await expect(service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'u',
      items: [line('prod-1', 1, 100)],
      landedCosts: [{ type: 'teleport' as 'freight', amount: 5 }],
    })).rejects.toThrow(/Invalid landed cost type/);
  });
});
