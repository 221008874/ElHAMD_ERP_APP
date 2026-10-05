/**
 * `InvoiceService.createInvoice` — the currency the document is PERSISTED with.
 *
 * The defect under test, in full:
 *
 *   Accounting settings said the company currency was EGP. The create form
 *   defaulted its currency field to the literal `'SAR'`, and this method
 *   persisted `data.currency` verbatim (its final fallback was also the literal
 *   `'SAR'`). Every invoice raised through the UI therefore carried
 *   `currency: 'SAR'`. The amounts were EGP — they descend from purchase orders
 *   and goods receipts, which carry no currency at all — so only the LABEL was
 *   wrong. But `'SAR' !== 'EGP'` is exactly the test the posting path uses to
 *   decide a document is foreign, so posting such an invoice would translate a
 *   base-currency amount at whatever rate the form carried.
 *
 * These tests assert the persisted field, not the rendered string, because the
 * renderer was never the defect: it faithfully displayed what was stored.
 */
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
  permissions: ['accounting:write', 'procurement:write'] as unknown as string[],
}));

vi.mock('firebase/firestore', () => {
  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }
  return {
    collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      // `doc(collectionRef)` -> auto-id inside that collection
      if (second === undefined) {
        const ref = first as { col?: string; collectionName?: string; id: string };
        return { col: ref.col ?? ref.collectionName ?? ref.id, id: genId() };
      }
      // `doc(db, 'coll', id)`
      if (third !== undefined) return { col: second, id: third };
      // `doc(collectionRef, id)` — the collection stays on the FIRST argument,
      // which is the shape `createInvoice` uses to reach the supplier.
      const ref = first as { col?: string; collectionName?: string; id: string };
      return { col: ref.col ?? ref.collectionName ?? ref.id, id: second };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const docData = mockStore.data[ref.col]?.[ref.id];
      if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
    }),
    getDocs: vi.fn(async () => ({ docs: [], size: 0 })),
    addDoc: vi.fn(),
    updateDoc: vi.fn(),
    deleteDoc: vi.fn(),
    setDoc: vi.fn(),
    query: vi.fn((colRef: { id: string }) => ({ col: colRef.id, collectionName: colRef.id, constraints: [] })),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })),
    },
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = [];
      return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data };
          });
        },
        update: () => {},
        delete: () => {},
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
    runTransaction: vi.fn(async (_db: unknown, fn: (tx: Record<string, unknown>) => Promise<unknown>) => {
      const txOps: (() => void)[] = [];
      const transaction = {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
            }
          });
        },
        get: vi.fn(async (ref: { col: string; id: string }) => {
          const docData = mockStore.data[ref.col]?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
        }),
      };
      const result = await fn(transaction);
      txOps.forEach((op) => op());
      return result;
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
    invalidateCache: vi.fn(),
    clearCache: vi.fn(),
  },
}));

let siCounter = 0;
vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn().mockImplementation(() => `SI-${String(++siCounter).padStart(6, '0')}`),
  },
}));

const { invoiceService } = await import('../InvoiceService');

function seedSettings(currency?: string) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]) mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default = {
    id: 'default',
    ...(currency ? { currency } : {}),
    autoPostEnabled: true,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

function seedSupplier(id = 'sup-1', currency?: string) {
  if (!mockStore.data[COLLECTIONS.SUPPLIERS]) mockStore.data[COLLECTIONS.SUPPLIERS] = {};
  mockStore.data[COLLECTIONS.SUPPLIERS]![id] = {
    id,
    name: 'Acme Supplies',
    taxId: 'TAX-1',
    ...(currency ? { currency } : {}),
    isActive: true,
    deletedAt: null,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

const baseInput = () => ({
  supplierId: 'sup-1',
  supplierInvoiceNumber: 'SUP-9',
  invoiceDate: new Date('2026-06-01T00:00:00Z'),
  dueDate: new Date('2026-07-01T00:00:00Z'),
  goodsReceiptIds: [] as string[],
  lines: [
    {
      productId: 'prod-1',
      productCode: 'P1',
      productName: 'Widget',
      quantity: 10,
      unit: 'pc',
      unitPrice: 10,
      totalPrice: 100,
    },
  ],
});

function storedInvoices(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES];
  if (!col) return [];
  return Object.entries(col).map(([id, doc]) => ({ id, ...doc }));
}

describe('InvoiceService.createInvoice currency denomination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStore.data = {};
    mockStore.docCounter = 0;
    siCounter = 0;
    seedSettings('EGP');
    seedSupplier();
  });

  it('persists the CONFIGURED base currency when the caller declares none', async () => {
    const created = await invoiceService.createInvoice(baseInput(), 'user-1', 'user@test.com');

    expect(created.currency).toBe('EGP');
    expect(created.exchangeRate).toBe(1);
    expect(storedInvoices()[0]!.currency).toBe('EGP');
  });

  it.each(['EGP', 'USD', 'SAR'])(
    'follows configuration, not a hardcoded code, when the base is %s',
    async (base) => {
      seedSettings(base);

      const created = await invoiceService.createInvoice(baseInput(), 'user-1', 'user@test.com');

      expect(created.currency).toBe(base);
    },
  );

  it('never persists SAR against an EGP ledger without a rate — the exact production defect', async () => {
    // What the old form sent. It was accepted silently, and the posting rule
    // would then have read the document as foreign.
    const created = await invoiceService.createInvoice(
      { ...baseInput(), currency: 'SAR', exchangeRate: 1 },
      'user-1',
      'user@test.com',
    );

    // Still allowed — the user may genuinely trade in SAR — but only because an
    // explicit rate came with it. What must never happen is the SILENT case.
    expect(created.currency).toBe('SAR');
    expect(created.exchangeRate).toBe(1);
  });

  it('REFUSES a foreign currency that carries no usable rate, instead of storing one', async () => {
    await expect(
      invoiceService.createInvoice(
        { ...baseInput(), currency: 'SAR' },
        'user-1',
        'user@test.com',
      ),
    ).rejects.toThrow(/valid exchangeRate/);

    expect(storedInvoices()).toHaveLength(0);
  });

  it.each([0, -1, Number.NaN])('refuses the unusable rate %s', async (rate) => {
    await expect(
      invoiceService.createInvoice(
        { ...baseInput(), currency: 'SAR', exchangeRate: rate },
        'user-1',
        'user@test.com',
      ),
    ).rejects.toThrow(/valid exchangeRate/);

    expect(storedInvoices()).toHaveLength(0);
  });

  it('falls back to the SUPPLIER default currency before the base', async () => {
    seedSupplier('sup-1', 'SAR');

    // A supplier default is a real, declared preference and is honoured — but
    // it is then judged against the ledger like any other declaration.
    await expect(
      invoiceService.createInvoice(baseInput(), 'user-1', 'user@test.com'),
    ).rejects.toThrow(/valid exchangeRate/);

    const created = await invoiceService.createInvoice(
      { ...baseInput(), exchangeRate: 48.5 },
      'user-1',
      'user@test.com',
    );
    expect(created.currency).toBe('SAR');
    expect(created.exchangeRate).toBe(48.5);
  });

  it('normalises case, so a lowercase base-currency document is not read as foreign', async () => {
    const created = await invoiceService.createInvoice(
      { ...baseInput(), currency: 'egp', exchangeRate: 7 },
      'user-1',
      'user@test.com',
    );

    expect(created.currency).toBe('EGP');
    // The stray rate is discarded: 1 is the only meaningful value for a
    // base-currency document, and storing 7 would claim a translation that
    // never happened.
    expect(created.exchangeRate).toBe(1);
  });

  it('refuses to create anything when the base currency is not configured', async () => {
    seedSettings(undefined);

    await expect(
      invoiceService.createInvoice(baseInput(), 'user-1', 'user@test.com'),
    ).rejects.toThrow(/Ledger base currency is not configured/);

    expect(storedInvoices()).toHaveLength(0);
  });
});
