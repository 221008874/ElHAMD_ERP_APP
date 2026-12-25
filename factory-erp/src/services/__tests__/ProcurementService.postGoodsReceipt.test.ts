import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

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
  permissions: ['inventory:write', 'inventory:transfer', 'procurement:write', 'procurement:approve', 'production:write', 'sales:write'] as any,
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
      fromDate: vi.fn((date: Date) => date),
    },
    runTransaction: vi.fn(async (_db: unknown, callback: (txn: { get: Function; set: Function; update: Function; delete: Function }) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string; collectionName?: string; constraints?: { field: string; op: string; value: unknown }[] }) => {
          if (Array.isArray(ref.constraints)) {
            const colName = ref.collectionName ?? ref.col;
            const colData = mockStore.data[colName];
            if (!colData) return { docs: [], size: 0 };
            let entries = Object.entries(colData);
            for (const c of ref.constraints) {
              if (c.op === '==') {
                entries = entries.filter(([, d]) => (d as Record<string, unknown>)[c.field] === c.value);
              } else if (c.op === 'in') {
                const arr = c.value as unknown[];
                entries = entries.filter(([, d]) => arr.includes((d as Record<string, unknown>)[c.field]));
              }
            }
            return {
              docs: entries.map(([id, d]) => ({
                id,
                data: () => {
                  const { id: _id, ...rest } = d as Record<string, unknown>;
                  return rest;
                },
              })),
              size: entries.length,
            };
          }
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

const { AuthorizationService } = await import('../AuthorizationService');
const { ProcurementService } = await import('../ProcurementService');
const { qualityService } = await import('../QualityService');

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

// postGoodsReceipt posts its journal inline (Option A) using the REAL
// AccountingEventHandler.resolveEntry + real services against the seeded
// store, so the accounting configuration must exist.
function seedAccount(id: string, code: string, name: string) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS][id] = {
    id, code, name, accountType: 'asset', level: 3,
    isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedProduct(id: string, code: string, name: string) {
  if (!mockStore.data[COLLECTIONS.PRODUCTS]) mockStore.data[COLLECTIONS.PRODUCTS] = {};
  mockStore.data[COLLECTIONS.PRODUCTS][id] = {
    id, code, name, unit: 'pcs', baseUnit: 'pcs', categoryId: 'cat-1',
    unitPrice: 5, costPrice: 5, isActive: true,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedAccountingConfig() {
  seedAccount('acc-inv', '1141', 'Inventory');
  seedAccount('acc-ap', '2110', 'Accounts Payable');
  if (!mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]) mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] = {
    id: 'default', currency: 'SAR', autoPostEnabled: true,
    defaultInventoryAccountId: 'acc-inv', defaultPayablesAccountId: 'acc-ap',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  const start = new Date('2026-01-01');
  const end = new Date('2026-12-31');
  if (!mockStore.data[COLLECTIONS.FISCAL_PERIODS]) mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {};
  mockStore.data[COLLECTIONS.FISCAL_PERIODS]['fp-1'] = {
    id: 'fp-1', periodNumber: 'FP-001', name: 'FY 2026',
    startDate: { toDate: () => start, valueOf: () => start.getTime() },
    endDate: { toDate: () => end, valueOf: () => end.getTime() },
    granularity: 'yearly', status: 'open',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

describe('ProcurementService.postGoodsReceipt', () => {
  let service: ProcurementService;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    mockStore.data[COLLECTIONS.WAREHOUSES] = {
      'wh-1': { id: 'wh-1', name: 'Main WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    // Accounting configuration for the inline (Option A) journal posting.
    seedAccountingConfig();
    seedProduct('prod-1', 'PC-1', 'Test Widget');
    // Initialize supplier data
    mockStore.data[COLLECTIONS.SUPPLIERS] = {
      'supplier-1': {
        id: 'supplier-1',
        name: 'Test Supplier',
        code: 'SUP-001',
        status: 'active',
        createdAt: mockTimestamp,
        updatedAt: mockTimestamp,
      },
    };
    service = new ProcurementService();
  });

  it('should throw error when trying to post a goods receipt against a purchase order that is not sent or partially_received', async () => {
    // setup: create a PO, approve it, send it, then create GR, then revert PO status to approved inside mock store
    const po = await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
      subtotal: 50, tax: 0, total: 50,
    });

    const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
    await service.approvePurchaseOrder(po.id);
    await service.sendPurchaseOrder(po.id); // now PO is sent

    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id,
      warehouseId: 'wh-1',
      receivedBy: 'user-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
    });

    // Revert PO status to approved (not sent) to simulate a race condition or manual change
    mockStore.data[COLLECTIONS.PURCHASE_ORDERS][po.id].status = 'approved';

    await expect(service.postGoodsReceipt(gr.id)).rejects.toThrow('Goods receipt can only be posted against a sent purchase order');
  });

  it('should throw error when trying to post an already posted goods receipt', async () => {
    // setup: create a PO, approve, send, create GR, post it (so it becomes posted)
    const po = await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
      subtotal: 50, tax: 0, total: 50,
    });

    const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
    await service.approvePurchaseOrder(po.id);
    await service.sendPurchaseOrder(po.id);

    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id,
      warehouseId: 'wh-1',
      receivedBy: 'user-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
    });

    // First post: should succeed
    await service.postGoodsReceipt(gr.id);
    const postedGr = await service.goodsReceipts.getById(gr.id);
    expect(postedGr!.status).toBe('posted');

    // Second post: should throw because the GR is no longer in draft
    await expect(service.postGoodsReceipt(gr.id)).rejects.toThrow('Only draft goods receipts can be posted');
  });

  it('should post goods receipt, update inventory, and update PO status (happy path)', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};

    const po = await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
      subtotal: 50, tax: 0, total: 50,
    });

    const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
    await service.approvePurchaseOrder(po.id);
    await service.sendPurchaseOrder(po.id);

    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id,
      warehouseId: 'wh-1',
      receivedBy: 'user-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
    });

    await service.postGoodsReceipt(gr.id);

    const postedGr = await service.goodsReceipts.getById(gr.id);
    expect(postedGr!.status).toBe('posted');

    const updatedPo = await service.purchaseOrders.getById(po.id);
    expect(updatedPo!.status).toBe('completed');

    // Check that a stock movement was created
    const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] || {});
    expect(movements).toHaveLength(1);
    const movement = movements[0];
    expect(movement.productId).toBe('prod-1');
    expect(movement.warehouseId).toBe('wh-1');
    expect(movement.movementType).toBe('in');
    expect(movement.quantity).toBe(10);
    expect(movement.referenceType).toBe('goods_receipt');
    expect(movement.referenceId).toBe(gr.id);
  });

  it('aggregates duplicate product lines before receiving inventory', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};

    const po = await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 5, unit: 'pcs', unitPrice: 10, totalPrice: 50 }],
      subtotal: 50, tax: 0, total: 50,
    });

    const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
    await service.approvePurchaseOrder(po.id);
    await service.sendPurchaseOrder(po.id);

    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id,
      warehouseId: 'wh-1',
      receivedBy: 'user-1',
      items: [
        { productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 2, unit: 'pcs', unitPrice: 10, totalPrice: 20 },
        { productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 3, unit: 'pcs', unitPrice: 10, totalPrice: 30 },
      ],
    });

    await service.postGoodsReceipt(gr.id);

    const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] ?? {});
    expect(levels).toHaveLength(1);
    expect(levels[0]!.quantity).toBe(5);
  });
  it('should post the purchase_receipt journal entry inline (atomic with the business transaction)', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};

    const po = await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
      subtotal: 50, tax: 0, total: 50,
    });

    const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
    await service.approvePurchaseOrder(po.id);
    await service.sendPurchaseOrder(po.id);

    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id,
      warehouseId: 'wh-1',
      receivedBy: 'user-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
    });

    await service.postGoodsReceipt(gr.id);

    // The posting is atomic: the journal entry is written in the SAME
    // transaction as the GR/PO/inventory updates.
    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {});
    const grJe = jes.find((j) => (j as any).sourceDocumentType === 'purchase_receipt');
    expect(grJe).toBeDefined();
    expect((grJe as any).sourceDocumentId).toBe(gr.id);
    expect((grJe as any).entryNumber).toBe('JE-000001');
    expect((grJe as any).periodId).toBe('fp-1');
    expect((grJe as any).status).toBe('posted');
    expect((grJe as any).totalDebit).toBe(50);
    expect((grJe as any).totalCredit).toBe(50);
    const lines = (grJe as any).lines;
    const invLine = lines.find((l: any) => l.accountId === 'acc-inv');
    const apLine = lines.find((l: any) => l.accountId === 'acc-ap');
    expect(invLine.debit).toBe(50);
    expect(invLine.credit).toBe(0);
    expect(apLine.debit).toBe(0);
    expect(apLine.credit).toBe(50);

    const balances = Object.values(mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] || {});
    expect(balances.some((b) => (b as any).accountId === 'acc-inv' && (b as any).periodDebit === 50)).toBe(true);
    expect(balances.some((b) => (b as any).accountId === 'acc-ap' && (b as any).periodCredit === 50)).toBe(true);
  });

  // A posted journal entry is denied by the deployed `journal_entries` create
  // rule unless it carries the posting actor and instant:
  //   validPostedJournalEntryFields() -> keys().hasAll(['periodId','postedBy','postedAt'])
  //                                      && postedBy == request.auth.uid
  //                                      && postedAt is timestamp
  // The atomic inline write bypasses JournalService.postEntry, so it must carry
  // them itself or the whole commit is rejected with a bare 403 and nothing is
  // posted (observed live: GR stuck at draft, "Missing or insufficient
  // permissions", while the fiscal period was open).
  it('stamps postedBy/postedAt on the inline purchase_receipt entry so the journal create rule admits it', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};

    const po = await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
      subtotal: 50, tax: 0, total: 50,
    });
    const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
    await service.approvePurchaseOrder(po.id);
    await service.sendPurchaseOrder(po.id);

    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id,
      warehouseId: 'wh-1',
      receivedBy: 'user-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
    });

    await service.postGoodsReceipt(gr.id);

    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {});
    const grJe = jes.find((j) => (j as any).sourceDocumentType === 'purchase_receipt') as any;
    expect(grJe).toBeDefined();
    expect(grJe.status).toBe('posted');
    expect(grJe.periodId).toBe('fp-1');
    expect(grJe.postedBy).toBe(mockAuthCtx.userId);
    expect(grJe.postedAt).toBeDefined();
    // Resolved defensively: the real SDK yields a Timestamp, test doubles a Date.
    const postedAtMillis = grJe.postedAt instanceof Date
      ? grJe.postedAt.getTime()
      : (grJe.postedAt?.toDate?.() as Date).getTime();
    expect(Number.isFinite(postedAtMillis)).toBe(true);
  });

  it('should fail loudly (no GR/PO/inventory mutation) when the accounting journal cannot be resolved', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};
    // autoPost on but default accounts unconfigured -> resolveEntry returns
    // null -> the whole posting aborts before any write.
    mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] = {
      ...(mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] as any),
      defaultInventoryAccountId: '',
      defaultPayablesAccountId: '',
    };

    const po = await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
      subtotal: 50, tax: 0, total: 50,
    });

    const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
    await service.approvePurchaseOrder(po.id);
    await service.sendPurchaseOrder(po.id);

    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id,
      warehouseId: 'wh-1',
      receivedBy: 'user-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
    });

    await expect(service.postGoodsReceipt(gr.id)).rejects.toThrow(
      'Failed to post the accounting journal entry for this goods receipt.',
    );

    const grNow = await service.goodsReceipts.getById(gr.id);
    expect(grNow!.status).toBe('draft');
    const poNow = await service.purchaseOrders.getById(po.id);
    expect(poNow!.status).toBe('sent');
    const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] || {});
    expect(movements).toHaveLength(0);
    expect(Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {})).toHaveLength(0);
    expect(Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] || {})).toHaveLength(0);
  });

  describe('traceability (G01/G02)', () => {
    async function setupSentPo() {
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      });
      const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
      await service.approvePurchaseOrder(po.id);
      await service.sendPurchaseOrder(po.id);
      return po;
    }

    it('persists per-line lot/serial/expiry from create through post', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};
      mockStore.data[COLLECTIONS.INSPECTION_PLANS] = {
        'plan-1': {
          id: 'plan-1', planNumber: 'IP-000001', name: 'Incoming', productId: 'prod-1',
          inspectionType: 'incoming', checks: [{ parameter: 'Visual', expectedValue: 'Good', required: true }],
          samplingMethod: 'full', samplingValue: 100, isActive: true, createdBy: 'user-1',
        },
      };
      const po = await setupSentPo();
      const expiry = new Date('2027-01-15T00:00:00Z');

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [{
          productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget',
          quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50,
          lotNumber: 'LOT-2026-001', serialNumber: 'SN-42', expiryDate: expiry,
        }],
      });
      const line = gr.items[0]!;
      expect(line.lotNumber).toBe('LOT-2026-001');
      expect(line.serialNumber).toBe('SN-42');
      expect(line.expiryDate).toEqual(expiry);

      await service.postGoodsReceipt(gr.id);

      const posted = await service.goodsReceipts.getById(gr.id);
      expect(posted!.status).toBe('posted');
      const postedLine = posted!.items[0]!;
      expect(postedLine.lotNumber).toBe('LOT-2026-001');
      expect(postedLine.serialNumber).toBe('SN-42');
      expect(postedLine.expiryDate).toEqual(expiry);
      const lots = Object.values(mockStore.data[COLLECTIONS.STOCK_LOTS] ?? {});
      expect(lots).toHaveLength(1);
      expect(lots[0]).toMatchObject({ lotNumber: 'LOT-2026-001', quantity: 10, availableQuantity: 0, qualityStatus: 'pending' });
      expect(Object.values(mockStore.data[COLLECTIONS.SERIAL_NUMBERS] ?? {})).toHaveLength(1);
      expect(Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] ?? {})[0]).toMatchObject({ quantity: 10, availableQuantity: 0, quarantinedQuantity: 10 });
    });

     it('holds controlled incoming stock until the linked inspection passes', async () => {
       const po = await setupSentPo();
       mockStore.data[COLLECTIONS.INSPECTION_PLANS] = {
         'plan-1': {
           id: 'plan-1', planNumber: 'IP-000001', name: 'Incoming', productId: 'prod-1',
           inspectionType: 'incoming', checks: [{ parameter: 'Visual', expectedValue: 'Good', required: true }],
           samplingMethod: 'full', samplingValue: 100, isActive: true, createdBy: 'user-1',
         },
       };
       const gr = await service.createGoodsReceipt({
         purchaseOrderId: po.id,
         warehouseId: 'wh-1',
         receivedBy: 'user-1',
         items: [{
           productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget',
           quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50,
           lotNumber: 'LOT-QA', serialNumber: 'SN-QA',
         }],
       });

       await service.postGoodsReceipt(gr.id);
       expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-1_wh-1']).toMatchObject({ quantity: 10, quarantinedQuantity: 10, availableQuantity: 0 });
       const lot = Object.values(mockStore.data[COLLECTIONS.STOCK_LOTS] ?? {}).find((candidate) => (candidate as Record<string, unknown>).lotNumber === 'LOT-QA') as Record<string, unknown>;
       expect(lot).toMatchObject({ status: 'quarantine', qualityStatus: 'pending', availableQuantity: 0 });
       const serial = Object.values(mockStore.data[COLLECTIONS.SERIAL_NUMBERS] ?? {})[0] as Record<string, unknown>;
       expect(serial).toMatchObject({ status: 'in_stock', qualityStatus: 'pending' });
       const inspection = Object.values(mockStore.data[COLLECTIONS.QUALITY_INSPECTIONS] ?? {})[0] as Record<string, unknown>;
       expect(inspection).toMatchObject({ referenceType: 'purchase_receipt', referenceId: gr.id, qualityHoldQuantity: 10 });

       // The mock freezes Timestamp.now() at mockTimestamp while the service's
      // `new Date()` for the auto-created inspection's scheduledDate stays real,
      // splitting the clock. Pin scheduledDate to the mocked clock so the
      // performed >= scheduled guard sees the production ordering.
      (inspection as Record<string, unknown>).scheduledDate = mockTimestamp;
      await qualityService.startInspection(inspection!.id as string);
       await qualityService.completeInspection(inspection!.id as string, 'pass', [], 10, 0, 0);
       expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-1_wh-1']).toMatchObject({ quantity: 10, quarantinedQuantity: 0, availableQuantity: 10 });
       const releasedLot = Object.values(mockStore.data[COLLECTIONS.STOCK_LOTS] ?? {}).find((candidate) => (candidate as Record<string, unknown>).lotNumber === 'LOT-QA') as Record<string, unknown>;
       expect(releasedLot).toMatchObject({ status: 'active', qualityStatus: 'passed', availableQuantity: 10 });
       const releasedSerial = Object.values(mockStore.data[COLLECTIONS.SERIAL_NUMBERS] ?? {})[0] as Record<string, unknown>;
       expect(releasedSerial).toMatchObject({ qualityStatus: 'passed' });
     });

     it('trims lot/serial, coerces a form-boundary expiry string, and drops empties', async () => {
      const po = await setupSentPo();

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [
          {
            productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget',
            quantity: 6, unit: 'pcs', unitPrice: 5, totalPrice: 30,
            lotNumber: '  LOT-9  ', serialNumber: '   ', expiryDate: '2027-06-30' as unknown as Date,
          },
          {
            productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget',
            quantity: 4, unit: 'pcs', unitPrice: 5, totalPrice: 20,
          },
        ],
      });

      const stored = await service.goodsReceipts.getById(gr.id);
      const traced = stored!.items[0]!;
      expect(traced.lotNumber).toBe('LOT-9');
      expect('serialNumber' in traced).toBe(false);
      expect(traced.expiryDate).toEqual(new Date('2027-06-30'));
      const plain = stored!.items[1]!;
      expect('lotNumber' in plain).toBe(false);
      expect('serialNumber' in plain).toBe(false);
      expect('expiryDate' in plain).toBe(false);
    });

    it('rejects an unparseable expiry date with nothing committed', async () => {
      const po = await setupSentPo();

      await expect(service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [{
          productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget',
          quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50,
          expiryDate: 'not-a-date' as unknown as Date,
        }],
      })).rejects.toThrow('Invalid expiry date');
      expect(Object.values(mockStore.data[COLLECTIONS.GOODS_RECEIPTS] || {})).toHaveLength(0);
    });
  });
});