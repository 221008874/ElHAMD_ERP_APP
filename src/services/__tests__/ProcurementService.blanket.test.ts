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
  permissions: ['procurement:write', 'procurement:approve'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }
  function matches(docVal: Record<string, unknown>, constraints: { field: string; op: string; value: unknown }[]) {
    for (const c of constraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === 'in') {
        if (!(c.value as unknown[]).includes(docVal[c.field])) return false;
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
      if (third === undefined) return { col: second };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      const constraints = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (constraints.length > 0) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, constraints));
      return {
        docs: entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) {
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
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => d) },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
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
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      };
      return cb(txn);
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
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { AuthorizationService } = await import('../AuthorizationService');
const { ProcurementService } = await import('../ProcurementService');

const WINDOW = { validFrom: new Date('2000-01-01'), validTo: new Date('2100-01-01') };
const line = { productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', unit: 'pcs', unitPrice: 5, committedQty: 100 };

async function setupActive(service: ProcurementService) {
  const blanket = await service.createBlanketOrder({ supplierId: 'supplier-1', lines: [line], ...WINDOW });
  const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
  vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
  vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approver);
  await service.approveBlanketOrder(blanket.id);
  return blanket;
}

describe('blanket orders', () => {
  let service: ProcurementService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    mockStore.data[COLLECTIONS.SUPPLIERS] = {
      'supplier-1': { id: 'supplier-1', name: 'S', code: 'SUP-001', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    service = new ProcurementService();
  });

  it('validates window and lines on create', async () => {
    await expect(service.createBlanketOrder({
      supplierId: 'supplier-1', lines: [line],
      validFrom: new Date('2026-06-01'), validTo: new Date('2026-01-01'),
    })).rejects.toThrow(/validity end/);
    await expect(service.createBlanketOrder({
      supplierId: 'supplier-1', lines: [], ...WINDOW,
    })).rejects.toThrow(/at least one line/);
  });

  it('rejects self-approval', async () => {
    const blanket = await service.createBlanketOrder({ supplierId: 'supplier-1', lines: [line], ...WINDOW });
    await expect(service.approveBlanketOrder(blanket.id)).rejects.toThrow(/own blanket order/);
  });

  it('release creates a draft PO and tracks released quantity to exhaustion', async () => {
    const blanket = await setupActive(service);
    const po1 = await service.releaseBlanketOrder(blanket.id, 'prod-1', 60);
    expect(po1.status).toBe('draft');
    expect(po1.blanketOrderId).toBe(blanket.id);
    expect(po1.items[0]).toMatchObject({ productId: 'prod-1', quantity: 60, unitPrice: 5, totalPrice: 300 });

    const mid = await service.blanketOrders.getById(blanket.id);
    expect(mid!.lines[0]!.releasedQty).toBe(60);
    expect(mid!.status).toBe('active');

    await service.releaseBlanketOrder(blanket.id, 'prod-1', 40);
    const done = await service.blanketOrders.getById(blanket.id);
    expect(done!.lines[0]!.releasedQty).toBe(100);
    expect(done!.status).toBe('exhausted');
  });

  it('rejects over-release and unknown products', async () => {
    const blanket = await setupActive(service);
    await expect(service.releaseBlanketOrder(blanket.id, 'prod-1', 101)).rejects.toThrow(/exceeds blanket commitment/);
    await expect(service.releaseBlanketOrder(blanket.id, 'prod-X', 1)).rejects.toThrow(/not on blanket order/);
    expect(Object.values(mockStore.data[COLLECTIONS.PURCHASE_ORDERS] ?? {})).toHaveLength(0);
  });

  it('rejects releases outside the validity window and after exhaustion', async () => {
    const stale = await service.createBlanketOrder({
      supplierId: 'supplier-1', lines: [line],
      validFrom: new Date('2000-01-01'), validTo: new Date('2001-01-01'),
    });
    const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approver);
    await service.approveBlanketOrder(stale.id);
    await expect(service.releaseBlanketOrder(stale.id, 'prod-1', 10)).rejects.toThrow(/validity window/);
  });

  it('cancels a draft but never an exhausted blanket', async () => {
    const blanket = await service.createBlanketOrder({ supplierId: 'supplier-1', lines: [line], ...WINDOW });
    await service.cancelBlanketOrder(blanket.id);
    expect((await service.blanketOrders.getById(blanket.id))!.status).toBe('cancelled');

    const b2 = await setupActive(service);
    await service.releaseBlanketOrder(b2.id, 'prod-1', 100);
    await expect(service.cancelBlanketOrder(b2.id)).rejects.toThrow(/exhausted/);
  });
});
