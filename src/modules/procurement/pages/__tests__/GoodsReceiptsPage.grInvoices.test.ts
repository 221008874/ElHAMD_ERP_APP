/**
 * GoodsReceiptsPage drawer mapping — summarizeGrInvoices helper tests.
 *
 * The GR details drawer renders its "الفواتير المرتبطة" (linked invoices)
 * section from `summarizeGrInvoices` (invoice numbers/amounts/status for
 * list-level links to /accounting/supplier-invoices). These tests cover the
 * mapping directly: field pass-through, defensive defaults, and empty input.
 */
import { vi, describe, it, expect } from 'vitest';

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(),
  getDocs: vi.fn(async () => ({ docs: [], size: 0 })),
  addDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  setDoc: vi.fn(),
  query: vi.fn(),
  where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  startAfter: vi.fn(() => ({})),
  serverTimestamp: vi.fn(() => new Date()),
  Timestamp: {
    now: vi.fn(() => new Date()),
    fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })),
  },
  writeBatch: vi.fn(() => ({
    set: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    commit: vi.fn(async () => {}),
  })),
  runTransaction: vi.fn(),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  signInWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(),
}));

vi.mock('../../../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../../../../services/AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn(),
    requireAllPermissions: vi.fn(),
    resolveAuthContext: vi.fn(),
  },
}));

vi.mock('../../../../services/DocumentNumberService', () => ({
  documentNumberService: { next: vi.fn() },
}));

const { summarizeGrInvoices } = await import('../GoodsReceiptsPage');

describe('summarizeGrInvoices — GR drawer invoice mapping', () => {
  it('maps invoice number, amounts, and status through (ids preserved)', () => {
    const result = summarizeGrInvoices([
      { id: 'inv-1', invoiceNumber: 'SI-001', total: 1150, balance: 400, status: 'partially_paid' },
      { id: 'inv-2', invoiceNumber: 'SI-002', total: 500, balance: 500, status: 'posted' },
    ]);

    expect(result).toEqual([
      { id: 'inv-1', invoiceNumber: 'SI-001', total: 1150, balance: 400, status: 'partially_paid' },
      { id: 'inv-2', invoiceNumber: 'SI-002', total: 500, balance: 500, status: 'posted' },
    ]);
  });

  it('falls back to defensive defaults for missing fields', () => {
    const result = summarizeGrInvoices([
      { id: 'inv-9', invoiceNumber: undefined, total: undefined, balance: undefined, status: undefined } as unknown as {
        id: string;
        invoiceNumber: string;
        total: number;
        balance: number;
        status: 'posted';
      },
    ]);

    expect(result).toEqual([{ id: 'inv-9', invoiceNumber: '—', total: 0, balance: 0, status: '—' }]);
  });

  it('returns an empty list for undefined, null, or empty input', () => {
    expect(summarizeGrInvoices(undefined)).toEqual([]);
    expect(summarizeGrInvoices(null)).toEqual([]);
    expect(summarizeGrInvoices([])).toEqual([]);
  });
});
