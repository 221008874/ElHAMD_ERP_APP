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
  permissions: ['sales:write', 'procurement:write', 'accounting:write', 'accounting:post'] as any,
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
      if (!colData) return { docs: [], size: 0, forEach: () => {} };
      let entries = Object.entries(colData);
      if (constraints.length > 0) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, constraints));
      const docs = entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } }));
      return { docs, size: docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
    }),
    addDoc: vi.fn(async () => ({ id: 'x', col: 'x' })),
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

const { CreditNoteService } = await import('../CreditNoteService');

function seedBase() {
  mockStore.data[COLLECTIONS.SUPPLIERS] = {
    'sup-1': { id: 'sup-1', name: 'Supplier A', code: 'SUP-1', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.CUSTOMERS] = {
    'cust-1': { id: 'cust-1', name: 'Customer A', code: 'CUST-1', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-ap': { id: 'acc-ap', code: '2110', name: 'AP', accountType: 'liability', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-ar': { id: 'acc-ar', code: '1130', name: 'AR', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-rev': { id: 'acc-rev', code: '4100', name: 'Revenue', accountType: 'revenue', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', autoPostEnabled: true,
      defaultPayablesAccountId: 'acc-ap', defaultReceivablesAccountId: 'acc-ar',
      defaultRevenueAccountId: 'acc-rev', defaultInventoryAccountId: 'acc-inv',
      currency: 'SAR', createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  const s = new Date('2026-01-01'); const e = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': { id: 'fp-1', status: 'open', startDate: { toDate: () => s, valueOf: () => s.getTime() }, endDate: { toDate: () => e, valueOf: () => e.getTime() }, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

describe('CreditNoteService', () => {
  let service: CreditNoteService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new CreditNoteService();
  });

  it('creates and posts an AP credit note linked to a supplier invoice, reducing its balance', async () => {
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      'inv-1': {
        id: 'inv-1', invoiceNumber: 'SI-001', supplierId: 'sup-1', supplierName: 'Supplier A',
        total: 1000, paidAmount: 0, balance: 1000, status: 'posted', currency: 'SAR',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const cn = await service.createCreditNote({
      direction: 'ap', counterpartyId: 'sup-1', invoiceId: 'inv-1', amount: 200, reason: 'Pricing correction',
    });
    expect(cn.status).toBe('draft');
    expect(cn.creditNoteNumber).toMatch(/^CN-/);
    expect(cn.total).toBe(200);

    await service.postCreditNote(cn.id);
    const posted = await service.getById(cn.id);
    expect(posted!.status).toBe('posted');
    expect(posted!.postedEntryId).toBeDefined();

    const inv = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'] as Record<string, unknown>;
    expect(inv.paidAmount).toBe(200);
    expect(inv.balance).toBe(800);
    expect(inv.status).toBe('partially_paid');

    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
    expect(jes).toHaveLength(1);
    const je = jes[0] as Record<string, unknown>;
    expect(je.sourceDocumentType).toBe('credit_note_ap');
    expect(je.periodId).toBe('fp-1');
    expect(je.postedBy).toBe('user-1');
    expect(je.postedAt).toEqual(mockTimestamp);
    const lines = je.lines as Array<{ accountId: string; debit: number; credit: number }>;
    expect(lines.find((l) => l.accountId === 'acc-ap')!.debit).toBe(200);
    expect(lines.find((l) => l.accountId === 'acc-inv')!.credit).toBe(200);
  });

  it('creates and posts an AR credit note for a customer invoice', async () => {
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {
      'cinv-1': {
        id: 'cinv-1', invoiceNumber: 'CIN-001', customerId: 'cust-1', customerName: 'Customer A',
        total: 500, paidAmount: 0, balance: 500, status: 'posted', currency: 'SAR',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const cn = await service.createCreditNote({
      direction: 'ar', counterpartyId: 'cust-1', invoiceId: 'cinv-1', amount: 500, reason: 'Goods damaged',
    });
    await service.postCreditNote(cn.id);
    const inv = mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]!['cinv-1'] as Record<string, unknown>;
    expect(inv.paidAmount).toBe(500);
    expect(inv.balance).toBe(0);
    expect(inv.status).toBe('paid');

    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
    const je = jes[0] as Record<string, unknown>;
    expect(je.sourceDocumentType).toBe('credit_note_ar');
    expect(je.periodId).toBe('fp-1');
    expect(je.postedBy).toBe('user-1');
    expect(je.postedAt).toEqual(mockTimestamp);
    const lines = je.lines as Array<{ accountId: string; debit: number; credit: number }>;
    expect(lines.find((l) => l.accountId === 'acc-rev')!.debit).toBe(500);
    expect(lines.find((l) => l.accountId === 'acc-ar')!.credit).toBe(500);
  });

  it('rejects credit exceeding invoice balance at creation and at posting', async () => {
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      'inv-1': {
        id: 'inv-1', invoiceNumber: 'SI-001', supplierId: 'sup-1', supplierName: 'Supplier A',
        total: 100, paidAmount: 90, balance: 10, status: 'partially_paid', currency: 'SAR',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    await expect(service.createCreditNote({
      direction: 'ap', counterpartyId: 'sup-1', invoiceId: 'inv-1', amount: 20, reason: 'too much',
    })).rejects.toThrow(/exceeds invoice balance/);

    // Create within balance then invoice paid down concurrently before posting
    const cn = await service.createCreditNote({
      direction: 'ap', counterpartyId: 'sup-1', invoiceId: 'inv-1', amount: 10, reason: 'ok',
    });
    // Simulate concurrent payment reducing balance to 5 before posting
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'] = {
      ...mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'] as object,
      paidAmount: 95, balance: 5,
    };
    await expect(service.postCreditNote(cn.id)).rejects.toThrow(/exceeds invoice balance/);
    expect((await service.getById(cn.id))!.status).toBe('draft');
    expect(Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(0);
  });

  it('posts an unlinked credit note without touching any invoice', async () => {
    const cn = await service.createCreditNote({
      direction: 'ar', counterpartyId: 'cust-1', amount: 100, reason: 'Goodwill credit',
    });
    await service.postCreditNote(cn.id);
    expect((await service.getById(cn.id))!.status).toBe('posted');
    expect(Object.values(mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] ?? {})).toHaveLength(0);
    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
    expect(jes).toHaveLength(1);
  });

  it('cancel guards', async () => {
    const cn = await service.createCreditNote({
      direction: 'ap', counterpartyId: 'sup-1', amount: 50, reason: 'test',
    });
    await service.cancelCreditNote(cn.id);
    expect((await service.getById(cn.id))!.status).toBe('cancelled');
    await expect(service.cancelCreditNote(cn.id)).rejects.toThrow(/already cancelled/);

    const cn2 = await service.createCreditNote({
      direction: 'ap', counterpartyId: 'sup-1', amount: 50, reason: 'test2',
    });
    await service.postCreditNote(cn2.id);
    await expect(service.cancelCreditNote(cn2.id)).rejects.toThrow(/Cannot cancel a posted/);
    await expect(service.postCreditNote(cn2.id)).rejects.toThrow(/Only draft/);
  });
});
