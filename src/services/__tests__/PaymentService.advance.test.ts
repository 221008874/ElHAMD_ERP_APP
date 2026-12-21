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
  permissions: ['procurement:write', 'sales:write', 'accounting:write', 'accounting:post'] as any,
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
    for (const c of cs) { if (c.op === '==') { if (v[c.field] !== c.value) return false; } else if (c.op === 'in') { if (!(c.value as unknown[]).includes(v[c.field])) return false; } }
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
    addDoc: vi.fn(async () => ({ id: 'x', col: 'x' })), updateDoc: vi.fn(async () => {}), deleteDoc: vi.fn(async () => {}), setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })), orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp), Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })) },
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
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (mockStore.data[ref.col]?.[ref.id]) mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; }); },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { PaymentService } = await import('../PaymentService');

function seedBase() {
  mockStore.data[COLLECTIONS.SUPPLIERS] = { 'sup-1': { id: 'sup-1', name: 'Supplier A', code: 'SUP-1', createdAt: mockTimestamp, updatedAt: mockTimestamp } };
  mockStore.data[COLLECTIONS.CUSTOMERS] = { 'cust-1': { id: 'cust-1', name: 'Customer A', code: 'CUST-1', createdAt: mockTimestamp, updatedAt: mockTimestamp } };
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-cash': { id: 'acc-cash', code: '1010', name: 'Cash', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-ap': { id: 'acc-ap', code: '2110', name: 'AP', accountType: 'liability', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-ar': { id: 'acc-ar', code: '1130', name: 'AR', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', autoPostEnabled: true, defaultCashAccountId: 'acc-cash', defaultBankAccountId: 'acc-cash',
      defaultPayablesAccountId: 'acc-ap', defaultReceivablesAccountId: 'acc-ar',
      currency: 'SAR', createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  const s = new Date('2026-01-01'); const e = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': { id: 'fp-1', status: 'open', startDate: { toDate: () => s, valueOf: () => s.getTime() }, endDate: { toDate: () => e, valueOf: () => e.getTime() }, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

describe('Payment advances and reconciliation', () => {
  let service: PaymentService;
  beforeEach(() => { mockStore.data = {}; mockStore.docCounter = 0; vi.clearAllMocks(); seedBase(); service = new PaymentService(); });

  it('creates an advance (no allocations) and keeps full amount as unallocated after posting', async () => {
    const pay = await service.createPayment({
      direction: 'payable', counterpartyId: 'sup-1', paymentDate: new Date('2026-06-15'),
      method: 'bank_transfer', accountId: 'acc-cash', currency: 'SAR', amount: 1000, allocations: [],
    }, 'user-1', 'user@test.com');
    expect(pay.unallocatedAmount).toBe(1000);
    expect(pay.allocations).toHaveLength(0);
    await service.postPayment(pay.id, 'user-1', 'user@test.com');
    const posted = await service.getById(pay.id);
    expect(posted!.status).toBe('posted');
    expect(posted!.unallocatedAmount).toBe(1000);
    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
    expect(jes).toHaveLength(1);
  });

  it('applies an advance to an invoice, reducing both balances', async () => {
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      'inv-1': { id: 'inv-1', invoiceNumber: 'SI-001', supplierId: 'sup-1', supplierName: 'Supplier A', total: 600, paidAmount: 0, balance: 600, status: 'posted', currency: 'SAR', invoiceDate: new Date('2026-06-10'), dueDate: new Date('2026-07-01'), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    const pay = await service.createPayment({
      direction: 'payable', counterpartyId: 'sup-1', paymentDate: new Date('2026-06-15'),
      method: 'bank_transfer', accountId: 'acc-cash', currency: 'SAR', amount: 1000, allocations: [],
    }, 'user-1', 'user@test.com');
    await service.postPayment(pay.id, 'user-1', 'user@test.com');
    await service.applyAdvanceToInvoice(pay.id, 'inv-1', 600, 'user-1', 'user@test.com');
    const inv = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'] as Record<string, unknown>;
    expect(inv.paidAmount).toBe(600); expect(inv.balance).toBe(0); expect(inv.status).toBe('paid');
    const updatedPay = await service.getById(pay.id);
    expect(updatedPay!.unallocatedAmount).toBe(400);
    expect(updatedPay!.totalAllocated).toBe(600);

    // The allocation this path appends must satisfy the `PaymentAllocation`
    // contract the UI actually reads. It used to write `supplierId`/`supplierName`
    // (not declared on `PaymentAllocation`), leaving `counterpartyId` undefined so
    // `PaymentsPage` blanks the counterparty when such a payment is edited, and it
    // labelled `invoiceCurrency` with the PAYMENT's currency instead of the
    // invoice's.
    expect(updatedPay!.allocations).toHaveLength(1);
    expect(updatedPay!.allocations[0]).toMatchObject({
      invoiceId: 'inv-1',
      invoiceNumber: 'SI-001',
      counterpartyId: 'sup-1',
      amountAllocated: 600,
      invoiceCurrency: 'SAR',
    });
    const alloc = updatedPay!.allocations[0] as unknown as Record<string, unknown>;
    expect(alloc.counterpartyId).toBeDefined();
    expect(alloc).not.toHaveProperty('supplierId');
    expect(alloc).not.toHaveProperty('supplierName');

    await expect(service.applyAdvanceToInvoice(pay.id, 'inv-1', 500, 'user-1', 'user@test.com')).rejects.toThrow(/Insufficient unallocated/);
  });

  it('marks a posted payment as cleared and bounced (with invoice unwind on bounce)', async () => {    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      'inv-1': { id: 'inv-1', invoiceNumber: 'SI-001', supplierId: 'sup-1', supplierName: 'Supplier A', total: 400, paidAmount: 0, balance: 400, status: 'posted', currency: 'SAR', invoiceDate: new Date('2026-06-10'), dueDate: new Date('2026-07-01'), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    const pay = await service.createPayment({
      direction: 'payable', counterpartyId: 'sup-1', paymentDate: new Date('2026-06-15'),
      method: 'check', accountId: 'acc-cash', currency: 'SAR', amount: 400,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'SI-001', supplierId: 'sup-1', supplierName: 'Supplier A', amountAllocated: 400 }],
    }, 'user-1', 'user@test.com');
    await service.postPayment(pay.id, 'user-1', 'user@test.com');
    await service.markPaymentCleared(pay.id, new Date('2026-06-20'));
    expect((await service.getById(pay.id))!.status).toBe('cleared');
    await expect(service.markPaymentCleared(pay.id)).rejects.toThrow(/Only posted/);
    await service.markPaymentBounced(pay.id, 'NSF');
    const bounced = await service.getById(pay.id);
    expect(bounced!.status).toBe('bounced');
    expect(bounced!.bouncedBy).toBe('user-1');
    expect(bounced!.bouncedAt).toBeDefined();
    expect(bounced!.bounceReason).toBe('NSF');
    const inv = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'] as Record<string, unknown>;
    expect(inv.paidAmount).toBe(0); expect(inv.balance).toBe(400); expect(inv.status).toBe('posted');
  });

  it('G10: advance/cleared/bounced audits carry before/after snapshots (action names unchanged)', async () => {
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      'inv-1': { id: 'inv-1', invoiceNumber: 'SI-001', supplierId: 'sup-1', supplierName: 'Supplier A', total: 600, paidAmount: 0, balance: 600, status: 'posted', currency: 'SAR', invoiceDate: new Date('2026-06-10'), dueDate: new Date('2026-07-01'), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    const pay = await service.createPayment({
      direction: 'payable', counterpartyId: 'sup-1', paymentDate: new Date('2026-06-15'),
      method: 'bank_transfer', accountId: 'acc-cash', currency: 'SAR', amount: 1000, allocations: [],
    }, 'user-1', 'user@test.com');
    await service.postPayment(pay.id, 'user-1', 'user@test.com');
    await service.applyAdvanceToInvoice(pay.id, 'inv-1', 600, 'user-1', 'user@test.com');
    await service.markPaymentCleared(pay.id, new Date('2026-06-20'));
    await service.markPaymentBounced(pay.id, 'NSF');

    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, any>[];
    const byAction = (action: string) => audits.filter((a) => a.action === action);

    // ADVANCE_APPLIED: payment totals 0/1000 → 600/400 + invoice 0/600/posted → 600/0/paid.
    // Two docs for the same action (pre-existing ctx + options-audit pair).
    const advanced = byAction('ADVANCE_APPLIED');
    expect(advanced).toHaveLength(2);
    for (const entry of advanced) {
      expect(entry.details.invoiceId).toBe('inv-1');
      expect(entry.details.amount).toBe(600);
      expect(entry.details.before).toEqual({ totalAllocated: 0, unallocatedAmount: 1000 });
      expect(entry.details.after).toEqual({ totalAllocated: 600, unallocatedAmount: 400 });
      expect(entry.details.invoices['inv-1']).toEqual({
        before: { paidAmount: 0, balance: 600, status: 'posted' },
        after: { paidAmount: 600, balance: 0, status: 'paid' },
      });
    }

    // PAYMENT_CLEARED: single options-audit doc, posted → cleared.
    const cleared = byAction('PAYMENT_CLEARED');
    expect(cleared).toHaveLength(1);
    expect(cleared[0]!.details.clearedAt).toBe(new Date('2026-06-20').toISOString());
    expect(cleared[0]!.details.before).toEqual({ status: 'posted' });
    expect(cleared[0]!.details.after).toEqual({ status: 'cleared', clearedAt: new Date('2026-06-20').toISOString() });

    // PAYMENT_BOUNCED: cleared → bounced + invoice unwind 600/0/paid → 0/600/posted.
    const bounced = byAction('PAYMENT_BOUNCED');
    expect(bounced).toHaveLength(2);
    for (const entry of bounced) {
      expect(entry.details.reason).toBe('NSF');
      expect(entry.details.before).toEqual({ status: 'cleared' });
      expect(entry.details.after).toEqual({ status: 'bounced' });
      expect(entry.details.invoices['inv-1']).toEqual({
        before: { paidAmount: 600, balance: 0, status: 'paid' },
        after: { paidAmount: 0, balance: 600, status: 'posted' },
      });
    }
  });
});
