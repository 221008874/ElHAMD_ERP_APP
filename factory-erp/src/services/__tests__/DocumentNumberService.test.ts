import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: [] as string[],
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => {
    if (!mockStore.data[name]) mockStore.data[name] = {};
    return { id: name, col: name, collectionName: name };
  },
  doc: vi.fn((first: unknown, second?: string, third?: string) => {
    if (second === undefined) {
      const ref = first as { collectionName?: string; id: string };
      return { col: ref.collectionName ?? ref.id, id: `doc-${Date.now()}` };
    }
    if (third === undefined) {
      return { col: second, id: `doc-${Date.now()}` };
    }
    return { col: second, id: third };
  }),
  serverTimestamp: vi.fn(() => mockTimestamp),
  Timestamp: {
    now: vi.fn(() => mockTimestamp),
    fromDate: vi.fn((date: Date) => date),
  },
  runTransaction: vi.fn(async (
    _db: unknown,
    callback: (txn: {
      get: (ref: { col: string; id: string }) => Promise<{ id: string; exists: () => boolean; data: () => Record<string, unknown> | undefined }>;
      set: (ref: { col: string; id: string }, data: Record<string, unknown>) => void;
      update: (ref: { col: string; id: string }, data: Record<string, unknown>) => void;
      delete: (ref: { col: string; id: string }) => void;
    }) => Promise<unknown>,
  ) => {
    const txn = {
      get: async (ref: { col: string; id: string }) => {
        const docData = mockStore.data[ref.col]?.[ref.id];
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
  writeBatch: vi.fn(() => ({
    set: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    commit: vi.fn(async () => {}),
  })),
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { DocumentNumberService } = await import('../DocumentNumberService');

beforeEach(() => {
  mockStore.data = {};
});

describe('DocumentNumberService', () => {
  it('issues the first number as a zero-padded 000001', async () => {
    const service = new DocumentNumberService();
    await expect(service.next('PR')).resolves.toBe('PR-000001');
  });

  it('increments sequentially across calls within the same sequence', async () => {
    const service = new DocumentNumberService();
    expect(await service.next('PR')).toBe('PR-000001');
    expect(await service.next('PR')).toBe('PR-000002');
    expect(await service.next('PR')).toBe('PR-000003');
  });

  it('keeps separate counters for different prefixes', async () => {
    const service = new DocumentNumberService();
    expect(await service.next('PR')).toBe('PR-000001');
    expect(await service.next('PO')).toBe('PO-000001');
    expect(await service.next('PR')).toBe('PR-000002');
    expect(await service.next('PO')).toBe('PO-000002');
  });

  it('allows an explicit sequenceId so shared prefixes stay independent', async () => {
    const service = new DocumentNumberService();
    expect(await service.next('PO', 'purchase_orders')).toBe('PO-000001');
    expect(await service.next('PO', 'production_orders')).toBe('PO-000001');
    expect(await service.next('PO', 'purchase_orders')).toBe('PO-000002');
  });

  it('honours a custom pad length', async () => {
    const service = new DocumentNumberService(3);
    expect(await service.next('PR')).toBe('PR-001');
    expect(await service.next('PR')).toBe('PR-002');
  });

  it('persists the counter so a new instance continues the sequence', async () => {
    await new DocumentNumberService().next('PR');
    const fresh = new DocumentNumberService();
    await expect(fresh.next('PR')).resolves.toBe('PR-000002');
  });

  it('recovers from a corrupt (non-numeric) counter value instead of producing NaN', async () => {
    mockStore.data[COLLECTIONS.DOCUMENT_COUNTERS] = {
      PR: { value: 'garbage' } as unknown as Record<string, unknown>,
    };
    const service = new DocumentNumberService();
    await expect(service.next('PR')).resolves.toBe('PR-000001');
  });

  it('writes the incremented value to the counter document', async () => {
    const service = new DocumentNumberService();
    await service.next('PR');
    await service.next('PR');
    expect(
      mockStore.data[COLLECTIONS.DOCUMENT_COUNTERS]?.['PR']?.value,
    ).toBe(2);
  });

  describe('WI-6 contention retries', () => {
    it('retries aborted transactions and then succeeds', async () => {
      const { runTransaction } = await import('firebase/firestore');
      const rt = vi.mocked(runTransaction);
      rt.mockRejectedValueOnce(new Error('Firestore ABORTED: contention on document_counters/PR'));
      rt.mockRejectedValueOnce(new Error('Firestore ABORTED: contention on document_counters/PR'));
      const service = new DocumentNumberService();
      await expect(service.next('PR')).resolves.toBe('PR-000001');
      expect(rt.mock.calls.length).toBeGreaterThanOrEqual(3);
    }, 10000);

    it('does not retry non-contention errors', async () => {
      const { runTransaction } = await import('firebase/firestore');
      const rt = vi.mocked(runTransaction);
      const callsBefore = rt.mock.calls.length;
      rt.mockRejectedValueOnce(new Error('Missing or insufficient permissions'));
      const service = new DocumentNumberService();
      await expect(service.next('PR')).rejects.toThrow(/permissions/);
      expect(rt.mock.calls.length).toBe(callsBefore + 1);
    });

    it('gives up after exhausting retries', async () => {
      const { runTransaction } = await import('firebase/firestore');
      const rt = vi.mocked(runTransaction);
      const callsBefore = rt.mock.calls.length;
      rt.mockRejectedValueOnce(new Error('ABORTED'));
      rt.mockRejectedValueOnce(new Error('ABORTED'));
      const service = new DocumentNumberService();
      await expect(service.next('PR', undefined, 1)).rejects.toThrow(/ABORTED/);
      expect(rt.mock.calls.length).toBe(callsBefore + 2);
    });
  });
});
