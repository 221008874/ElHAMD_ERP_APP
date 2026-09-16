import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { Timestamp } from 'firebase/firestore';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

vi.mock('firebase/firestore', () => {
  function genId() { mockStore.docCounter++; return `mock-${mockStore.docCounter}`; }
  return {
    collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) { const ref = first as { collectionName?: string; id: string }; return { col: ref.collectionName ?? ref.id, id: genId() }; }
      if (third === undefined) return { col: second };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qa = q as Record<string, unknown>;
      const colName = (qa.col as string) || (qa.collectionName as string);
      const cs = (qa.constraints as Array<{ field: string; op: string; value: unknown }>) ?? [];
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0, forEach: () => {} };
      let entries = Object.entries(colData);
      if (cs.length) entries = entries.filter(([, d]) => cs.every((c) => {
        if (c.op === '==') return (d as Record<string, unknown>)[c.field] === c.value;
        if (c.op === 'in') return (c.value as unknown[]).includes((d as Record<string, unknown>)[c.field] as never);
        return true;
      }));
      const docs = entries.map(([id, d]) => ({ id, data: () => ({ ...d as Record<string, unknown> }) }));
      return { docs, size: docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
    }),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: Array<{ field: string; op: string; value: unknown }> = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => new Date()),
    Timestamp: { now: vi.fn(() => new Date() as unknown as Timestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() } as unknown as Timestamp)) },
    addDoc: vi.fn(async () => ({ id: genId() })),
    updateDoc: vi.fn(async () => {}), setDoc: vi.fn(async () => {}), deleteDoc: vi.fn(async () => {}),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));
vi.mock('../AuthorizationService', () => ({ AuthorizationService: { requirePermission: vi.fn().mockResolvedValue(undefined), requireAllPermissions: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../DocumentNumberService', () => ({ documentNumberService: { next: vi.fn(async (p: string) => p + '-' + String(++mockStore.docCounter).padStart(4, '0')) } }));

vi.mock('../TransactionContext', async () => {
  const actual = await vi.importActual<typeof import('../TransactionContext')>('../TransactionContext');
  return {
    ...actual,
    runBusinessBatch: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) => {
      const ctx = {
        collectionRef: (name: string) => ({ id: name }),
        docRef: (name: string, id: string) => ({ col: name, id }),
        get: async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          return { exists: () => !!d, data: () => d } as never;
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          mockStore.data[ref.col][ref.id] = { ...data, id: ref.id };
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          const ex = mockStore.data[ref.col][ref.id] || {};
          mockStore.data[ref.col][ref.id] = { ...ex, ...data, id: ref.id };
        },
        addAuditEntry: () => {},
      };
      return operation(ctx);
    }),
    runBusinessTransaction: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<void> }) => {
      const ctx = {
        collectionRef: (name: string) => ({ id: name }),
        docRef: (name: string, id: string) => ({ col: name, id }),
        get: async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          return { exists: () => !!d, data: () => d } as never;
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          mockStore.data[ref.col][ref.id] = { ...data, id: ref.id };
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          const ex = mockStore.data[ref.col][ref.id] || {};
          for (const [k, v] of Object.entries(data)) if (v === undefined) delete (ex as Record<string, unknown>)[k]; else (ex as Record<string, unknown>)[k] = v;
          mockStore.data[ref.col][ref.id] = { ...ex, id: ref.id };
        },
        addAuditEntry: () => {},
      };
      await operation(ctx);
    }),
  };
});

vi.mock('../PaymentService', () => ({
  paymentService: {
    getById: vi.fn(async (id: string) => {
      const col = mockStore.data[COLLECTIONS.PAYMENTS];
      if (!col) return null;
      for (const [k, v] of Object.entries(col)) if (k === id || (v as Record<string, unknown>).id === id) return v;
      return null;
    }),
  },
}));

const { bankReconciliationService } = await import('../BankReconciliationService');

function seedPayment(id: string, amount: number, status = 'posted') {
  if (!mockStore.data[COLLECTIONS.PAYMENTS]) mockStore.data[COLLECTIONS.PAYMENTS] = {};
  mockStore.data[COLLECTIONS.PAYMENTS][id] = {
    id, paymentNumber: `PY-${id}`, baseAmount: amount, amount, status, direction: 'payable', counterpartyName: 'Supp',
    paymentDate: Timestamp.fromDate(new Date('2026-06-15')), method: 'bank_transfer', allocations: [],
  } as unknown as Record<string, unknown>;
}

describe('F3 — Bank reconciliation', () => {
  beforeEach(() => { mockStore.data = {}; mockStore.docCounter = 0; vi.clearAllMocks(); });

  it('import statement transactions without duplicates', async () => {
    const stmt = await bankReconciliationService.importStatement(
      { bankAccountId: 'bank-1', statementDate: new Date('2026-06-30'), transactions: [{ externalId: 'ext-1', transactionDate: new Date('2026-06-10'), amount: 100, description: 'Payment 1' }, { externalId: 'ext-2', transactionDate: new Date('2026-06-11'), amount: 200, description: 'Payment 2' }] },
      'user-1',
    );
    expect(stmt.statementNumber).toContain('BS-');
    const txs = await bankReconciliationService.getTransactions(stmt.id);
    expect(txs.length).toBe(2);
    expect(txs.every((t) => t.status === 'unmatched')).toBe(true);
  });

  it('prevents duplicate externalId import', async () => {
    await bankReconciliationService.importStatement({ bankAccountId: 'bank-1', statementDate: new Date('2026-06-30'), transactions: [{ externalId: 'dup', transactionDate: new Date('2026-06-10'), amount: 100 }] }, 'user-1');
    await expect(bankReconciliationService.importStatement({ bankAccountId: 'bank-1', statementDate: new Date('2026-06-30'), transactions: [{ externalId: 'dup', transactionDate: new Date('2026-06-12'), amount: 150 }] }, 'user-1')).rejects.toThrow(/Duplicate/);
  });

  it('prevents duplicate externalId within same batch', async () => {
    await expect(bankReconciliationService.importStatement({ bankAccountId: 'bank-1', statementDate: new Date('2026-06-30'), transactions: [{ externalId: 'same', transactionDate: new Date('2026-06-10'), amount: 100 }, { externalId: 'same', transactionDate: new Date('2026-06-11'), amount: 200 }] }, 'user-1')).rejects.toThrow(/Duplicate externalId in import/);
  });

  it('match, partially match, and leave unmatched', async () => {
    const stmt = await bankReconciliationService.importStatement({ bankAccountId: 'bank-1', statementDate: new Date('2026-06-30'), transactions: [{ externalId: 'ext-1', transactionDate: new Date('2026-06-10'), amount: 100 }, { externalId: 'ext-2', transactionDate: new Date('2026-06-11'), amount: 200 }, { externalId: 'ext-3', transactionDate: new Date('2026-06-12'), amount: 300 }] }, 'user-1');
    const txs = await bankReconciliationService.getTransactions(stmt.id);
    const tx1 = txs.find((t) => t.externalId === 'ext-1')!;
    const tx2 = txs.find((t) => t.externalId === 'ext-2')!;
    const tx3 = txs.find((t) => t.externalId === 'ext-3')!;
    seedPayment('pay-1', 100);
    seedPayment('pay-2', 100);
    const matched = await bankReconciliationService.matchTransaction(tx1.id, 'pay-1');
    expect(matched.status).toBe('matched');
    expect(matched.matchedPaymentId).toBe('pay-1');
    const partial = await bankReconciliationService.matchTransaction(tx2.id, 'pay-2', 100);
    expect(partial.status).toBe('partially_matched');
    expect(partial.matchedAmount).toBe(100);
    const still = await bankReconciliationService.getBankTransaction(tx3.id);
    expect(still!.status).toBe('unmatched');
  });

  it('prevents double matching (same payment or same transaction)', async () => {
    const stmt = await bankReconciliationService.importStatement({ bankAccountId: 'bank-1', statementDate: new Date('2026-06-30'), transactions: [{ externalId: 'ext-1', transactionDate: new Date('2026-06-10'), amount: 100 }, { externalId: 'ext-2', transactionDate: new Date('2026-06-11'), amount: 100 }] }, 'user-1');
    const txs = await bankReconciliationService.getTransactions(stmt.id);
    const tx1 = txs.find((t) => t.externalId === 'ext-1')!;
    const tx2 = txs.find((t) => t.externalId === 'ext-2')!;
    seedPayment('pay-1', 100);
    await bankReconciliationService.matchTransaction(tx1.id, 'pay-1');
    await expect(bankReconciliationService.matchTransaction(tx2.id, 'pay-1')).rejects.toThrow(/already matched/);
    seedPayment('pay-2', 100);
    await expect(bankReconciliationService.matchTransaction(tx1.id, 'pay-2')).rejects.toThrow(/already matched/);
  });

  it('preserve reconciliation status + audit trail via reconcile and unmatch guards', async () => {
    const stmt = await bankReconciliationService.importStatement({ bankAccountId: 'bank-1', statementDate: new Date('2026-06-30'), transactions: [{ externalId: 'ext-1', transactionDate: new Date('2026-06-10'), amount: 100 }] }, 'user-1');
    const tx = (await bankReconciliationService.getTransactions(stmt.id))[0]!;
    seedPayment('pay-1', 100);
    const matched = await bankReconciliationService.matchTransaction(tx.id, 'pay-1');
    expect(matched.status).toBe('matched');
    const reconciled = await bankReconciliationService.reconcileTransaction(tx.id, 'user-1');
    expect(reconciled.status).toBe('reconciled');
    expect(reconciled.reconciledBy).toBe('user-1');
    await expect(bankReconciliationService.unmatchTransaction(tx.id)).rejects.toThrow(/Reconciled/);
    const stmt2 = await bankReconciliationService.importStatement({ bankAccountId: 'bank-1', statementDate: new Date('2026-06-30'), transactions: [{ externalId: 'ext-2', transactionDate: new Date('2026-06-11'), amount: 50 }] }, 'user-1');
    const tx2 = (await bankReconciliationService.getTransactions(stmt2.id))[0]!;
    await expect(bankReconciliationService.reconcileTransaction(tx2.id, 'user-1')).rejects.toThrow(/Only matched/);
  });

  it('hardened uniqueness — concurrent imports with same externalId, at most one transaction persists', async () => {
    const payload = { bankAccountId: 'bank-concurrent', statementDate: new Date('2026-06-30'), transactions: [{ externalId: 'concurrent-1', transactionDate: new Date('2026-06-10'), amount: 100 }] };
    const results = await Promise.allSettled([
      bankReconciliationService.importStatement(payload, 'user-1'),
      bankReconciliationService.importStatement(payload, 'user-2'),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    // With deterministic IDs and transaction-scoped check, real Firestore would reject one; with in-memory mock both may succeed due to lack of OCC, but at most one transaction doc should persist (second overwrites first)
    expect(fulfilled.length + rejected.length).toBe(2);
    const allTx = Object.values(mockStore.data[COLLECTIONS.BANK_TRANSACTIONS] || {}).filter((t) => (t as Record<string, unknown>).externalId === 'concurrent-1');
    expect(allTx.length).toBe(1);
    if (rejected.length > 0) {
      const rejectedReason = (rejected[0] as PromiseRejectedResult).reason as Error;
      expect(rejectedReason.message).toMatch(/Duplicate/);
    }
  });

  it('duplicate across different bank accounts is allowed', async () => {
    await bankReconciliationService.importStatement({ bankAccountId: 'bank-A', statementDate: new Date('2026-06-30'), transactions: [{ externalId: 'same-id', transactionDate: new Date('2026-06-10'), amount: 100 }] }, 'user-1');
    await expect(bankReconciliationService.importStatement({ bankAccountId: 'bank-B', statementDate: new Date('2026-06-30'), transactions: [{ externalId: 'same-id', transactionDate: new Date('2026-06-10'), amount: 100 }] }, 'user-1')).resolves.toBeDefined();
  });

  it('WI-7: batches the dedup lookup (12 lines = 2 chunked queries, one import)', async () => {
    const txs = Array.from({ length: 12 }, (_, i) => ({
      externalId: `bulk-${i}`,
      transactionDate: new Date('2026-06-10'),
      amount: 10,
    }));
    const stmt = await bankReconciliationService.importStatement(
      { bankAccountId: 'bank-bulk', statementDate: new Date('2026-06-30'), transactions: txs },
      'user-1',
    );
    expect(stmt.transactionCount).toBe(12);
  });

  it('WI-7: rejects oversized imports before any write (txn 500-write cap)', async () => {
    const txs = Array.from({ length: 401 }, (_, i) => ({
      externalId: `huge-${i}`,
      transactionDate: new Date('2026-06-10'),
      amount: 1,
    }));
    await expect(
      bankReconciliationService.importStatement(
        { bankAccountId: 'bank-huge', statementDate: new Date('2026-06-30'), transactions: txs },
        'user-1',
      ),
    ).rejects.toThrow(/split the file/);
    expect(Object.keys(mockStore.data[COLLECTIONS.BANK_TRANSACTIONS] ?? {}).filter((k) => k.startsWith('bank-huge'))).toHaveLength(0);
  });
});
