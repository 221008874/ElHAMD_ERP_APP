import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockGetById = vi.fn();
const mockRunBusinessTransaction = vi.hoisted(() => vi.fn());
const mockCtx = vi.hoisted(() => ({
  userId: 'u1',
  get: vi.fn(),
  set: vi.fn(),
  update: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  where: vi.fn(),
  doc: vi.fn((first: { collectionName?: string; id: string }, second?: string, third?: string) => ({
    id: third ?? second ?? 'auto-1',
    col: second ?? first.collectionName ?? first.id,
  })),
  serverTimestamp: vi.fn(() => ({ __sentinel: 'serverTimestamp' })),
}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: (...args: unknown[]) => mockRunBusinessTransaction(...args),
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    protected collectionName: string;

    constructor(collectionName: string) {
      this.collectionName = collectionName;
    }

    getCollectionRef = () => ({ id: this.collectionName, collectionName: this.collectionName });
    getDocRef = (id: string) => ({ id, col: this.collectionName });
    getById = (...args: unknown[]) => mockGetById(...args);
  },
}));

const { BaseEntityService } = await import('../BaseEntityService');

interface TestDoc {
  id: string;
  status?: string;
  notes?: string;
}

class TestDocs extends BaseEntityService<TestDoc> {
  constructor() {
    super('test_docs');
  }
}

describe('BaseEntityService audited mutations', () => {
  let svc: TestDocs;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRunBusinessTransaction.mockImplementation(
      async ({ operation }: { operation: (ctx: typeof mockCtx) => Promise<unknown> }) => operation(mockCtx),
    );
    mockCtx.get.mockResolvedValue({
      id: 'd1',
      exists: () => true,
      data: () => ({ id: 'd1', status: 'draft', notes: 'old' }),
    });
    svc = new TestDocs();
  });

  it('writes updates and their audit in one transaction', async () => {
    await svc.updateWithAudit('d1', { notes: 'x' }, 'u1', 'u1@example.com');

    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.get).toHaveBeenCalledWith({ id: 'd1', col: 'test_docs' });
    expect(mockCtx.update).toHaveBeenCalledWith(
      { id: 'd1', col: 'test_docs' },
      { notes: 'x', updatedBy: 'u1', updatedAt: { __sentinel: 'serverTimestamp' } },
    );
    const options = mockRunBusinessTransaction.mock.calls[0]?.[0] as {
      audit: { action: string; resource: string; resourceId: string; userId: string; userEmail: string; metadata: (result: unknown) => unknown };
    };
    expect(options.audit).toMatchObject({
      action: 'update',
      resource: 'test_docs',
      resourceId: 'd1',
      userId: 'u1',
      userEmail: 'u1@example.com',
    });
    expect(options.audit.metadata({ before: { id: 'd1' }, after: { notes: 'x' } })).toEqual({
      before: { id: 'd1' },
      after: { notes: 'x' },
    });
  });

  it('writes creations and their audit in one transaction', async () => {
    mockGetById.mockResolvedValue({ id: 'auto-1', name: 'Item' });

    const result = await svc.createWithAudit({ name: 'Item' }, 'u1', 'u1@example.com');

    expect(result).toEqual({ id: 'auto-1', name: 'Item' });
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.set).toHaveBeenCalledWith(
      { id: 'auto-1', col: 'test_docs' },
      {
        name: 'Item',
        deletedAt: null,
        createdAt: { __sentinel: 'serverTimestamp' },
        updatedAt: { __sentinel: 'serverTimestamp' },
        createdBy: 'u1',
      },
    );
    const options = mockRunBusinessTransaction.mock.calls[0]?.[0] as {
      audit: { action: string; resource: string; userId: string; userEmail: string; metadata: { data: Record<string, unknown> } };
    };
    expect(options.audit).toMatchObject({
      action: 'create',
      resource: 'test_docs',
      userId: 'u1',
      userEmail: 'u1@example.com',
      metadata: { data: { name: 'Item' } },
    });
  });

  it('writes soft deletes and their audit in one transaction', async () => {
    await svc.softDeleteWithAudit('d1', 'u1', 'u1@example.com');

    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.get).toHaveBeenCalledWith({ id: 'd1', col: 'test_docs' });
    expect(mockCtx.update).toHaveBeenCalledWith(
      { id: 'd1', col: 'test_docs' },
      { deletedAt: { __sentinel: 'serverTimestamp' }, updatedAt: { __sentinel: 'serverTimestamp' } },
    );
    const options = mockRunBusinessTransaction.mock.calls[0]?.[0] as {
      audit: { action: string; resource: string; resourceId: string; userId: string; userEmail: string; metadata: (result: unknown) => unknown };
    };
    expect(options.audit).toMatchObject({
      action: 'soft-delete',
      resource: 'test_docs',
      resourceId: 'd1',
      userId: 'u1',
      userEmail: 'u1@example.com',
    });
    expect(options.audit.metadata({ id: 'd1' })).toEqual({ deleted: { id: 'd1' } });
  });

  it('keeps lifecycle updates available', async () => {
    const lifecyclePayload = {
      status: 'posted',
      postedBy: 'u1',
      postedAt: new Date('2026-09-25T00:00:00Z'),
      reversalOfId: 'je-original',
    };

    await svc.updateWithAudit('d1', lifecyclePayload, 'u1', 'u1@example.com');

    expect(mockCtx.update).toHaveBeenCalledWith(
      { id: 'd1', col: 'test_docs' },
      { ...lifecyclePayload, updatedBy: 'u1', updatedAt: { __sentinel: 'serverTimestamp' } },
    );
  });

  it('refuses terminal guarded states without starting a transaction', async () => {
    mockGetById.mockResolvedValue({ id: 'd1', status: 'posted' });

    await expect(svc.updateWithAuditGuarded('d1', { notes: 'x' }, 'u1', 'u1@example.com')).rejects.toThrow(
      /already posted/,
    );
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  it('uses an explicit guarded status without an extra read', async () => {
    await svc.updateWithAuditGuarded('d1', { notes: 'x' }, 'u1', 'u1@example.com', 'approved');

    expect(mockGetById).not.toHaveBeenCalled();
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.get).toHaveBeenCalledTimes(1);
  });

  it.each([
    'status',
    'approvedAt',
    'approvedBy',
    'postedAt',
    'postedBy',
    'completedAt',
    'completedBy',
    'cancelledAt',
    'cancelledBy',
    'cancelReason',
    'reversalOfId',
    'reversedById',
    'reversedBy',
    'reversedAt',
    'reversalReason',
    'bouncedAt',
    'bouncedBy',
    'bounceReason',
    'reversedByEntryId',
    'reversesEntryId',
  ])('rejects lifecycle field %s before starting a transaction', async (field) => {
    await expect(
      svc.updateWithAuditGuarded('d1', { [field]: 'value' }, 'u1', 'u1@example.com', 'draft'),
    ).rejects.toThrow(new RegExp(`lifecycle fields: ${field}`));
    expect(mockGetById).not.toHaveBeenCalled();
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });
});
