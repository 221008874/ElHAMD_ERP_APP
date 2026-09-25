import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockGetById = vi.fn();
const mockUpdate = vi.fn();
const mockAudit = vi.fn();

// Same isolation pattern as AuthService.changePassword.test.ts: stub the
// persistence base so no Firestore/rules are touched; the firestore value
// import in BaseEntityService is stubbed because it is never exercised here.
vi.mock('firebase/firestore', () => ({
  where: vi.fn(),
  serverTimestamp: vi.fn(() => ({ __sentinel: 'serverTimestamp' })),
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    getById = (...args: unknown[]) => mockGetById(...args);
    update = (...args: unknown[]) => mockUpdate(...args);
    audit = (...args: unknown[]) => mockAudit(...args);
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

describe('BaseEntityService audit stamping (S1b)', () => {
  let svc: TestDocs;

  beforeEach(() => {
    vi.clearAllMocks();
    svc = new TestDocs();
  });

  it('updateWithAudit stamps updatedBy into the written payload', async () => {
    mockGetById.mockResolvedValue({ id: 'd1', status: 'draft' });
    mockUpdate.mockResolvedValue(undefined);

    await svc.updateWithAudit('d1', { notes: 'x' }, 'u1', 'u1@example.com');

    expect(mockUpdate).toHaveBeenCalledWith('d1', { notes: 'x', updatedBy: 'u1' });
    expect(mockAudit).toHaveBeenCalledWith(
      'update',
      'd1',
      'u1',
      'u1@example.com',
      expect.objectContaining({}),
    );
  });

  it('updateWithAudit remains available to domain lifecycle flows', async () => {
    mockGetById.mockResolvedValue({ id: 'd1', status: 'draft' });
    mockUpdate.mockResolvedValue(undefined);
    const lifecyclePayload = {
      status: 'posted',
      postedBy: 'u1',
      postedAt: new Date('2026-09-25T00:00:00Z'),
      reversalOfId: 'je-original',
    };

    await svc.updateWithAudit('d1', lifecyclePayload, 'u1', 'u1@example.com');

    expect(mockUpdate).toHaveBeenCalledWith('d1', { ...lifecyclePayload, updatedBy: 'u1' });
  });

  it('updateWithAuditGuarded refuses terminal states without writing', async () => {
    mockGetById.mockResolvedValue({ id: 'd1', status: 'posted' });

    await expect(svc.updateWithAuditGuarded('d1', { notes: 'x' }, 'u1', 'u1@example.com')).rejects.toThrow(
      /already posted/,
    );
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('updateWithAuditGuarded allows working states and stamps updatedBy', async () => {
    mockGetById.mockResolvedValue({ id: 'd1', status: 'draft' });
    mockUpdate.mockResolvedValue(undefined);

    await svc.updateWithAuditGuarded('d1', { notes: 'x' }, 'u1', 'u1@example.com', undefined, 'Invoice');

    expect(mockUpdate).toHaveBeenCalledWith('d1', { notes: 'x', updatedBy: 'u1' });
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
  ])('updateWithAuditGuarded rejects lifecycle field %s', async (field) => {
    await expect(
      svc.updateWithAuditGuarded('d1', { [field]: 'value' }, 'u1', 'u1@example.com', 'draft'),
    ).rejects.toThrow(new RegExp(`lifecycle fields: ${field}`));
    expect(mockGetById).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('updateWithAuditGuarded trusts an explicit status without re-reading', async () => {
    mockUpdate.mockResolvedValue(undefined);

    await svc.updateWithAuditGuarded('d1', { notes: 'x' }, 'u1', 'u1@example.com', 'approved');

    // Exactly one read: the before-snapshot inside updateWithAudit. The guard
    // itself must not add a second read when the status is supplied.
    expect(mockGetById).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith('d1', { notes: 'x', updatedBy: 'u1' });

    await expect(
      svc.updateWithAuditGuarded('d1', { notes: 'x' }, 'u1', 'u1@example.com', 'cancelled'),
    ).rejects.toThrow(/already cancelled/);
  });
});
