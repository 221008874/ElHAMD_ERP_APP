import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockGetById = vi.fn();
const mockRunBusinessTransaction = vi.hoisted(() => vi.fn());
const mockCtx = vi.hoisted(() => ({
  userId: 'actor-1',
  userEmail: 'actor@example.com',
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

// PHASE 5: UsersService now imports AuthorizationService (for restoreUser's
// users:write check), which constructs the Firestore client at import time. The
// suite never issues I/O, but the firestore-io gate is reachability-based, so the
// client must be replaced rather than merely left unused.
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

// The offboarding-floor work gave `updateWithAudit` / `softDeleteWithAudit`
// their own `users:write` / `users:delete` checks (they previously had none), so
// these three mutations now reach AuthorizationService. This suite is about audit
// PII, not about authorization: the gate is satisfied here so the assertions
// below keep testing what they were written to test. The refusal behaviour of the
// gate itself is covered in UsersService.ownerFloor.test.ts.
const mockRequirePermission = vi.hoisted(() => vi.fn());
vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
    requireAllPermissions: vi.fn(),
    resolveAuthContext: vi.fn(),
    invalidateCache: vi.fn(),
    clearCache: vi.fn(),
  },
}));

// `readProvisionedUsers()` constructs its own BaseService over `users`; the
// owner floor must not be able to read anything on this suite's behalf.
const mockUserQuery = vi.hoisted(() => vi.fn());
vi.mock('../BaseService', () => ({
  BaseService: class {
    protected collectionName: string;

    constructor(collectionName: string) {
      this.collectionName = collectionName;
    }

    getCollectionRef = () => ({ id: this.collectionName, collectionName: this.collectionName });
    getDocRef = (id: string) => ({ id, col: this.collectionName });
    getById = (...args: unknown[]) => mockGetById(...args);
    query = (...args: unknown[]) => mockUserQuery(...args);
  },
}));

const { UsersService } = await import('../UsersService');

interface AuditShape {
  action: string;
  resource: string;
  resourceId: string;
  userId: string;
  userEmail: string;
  metadata: Record<string, unknown> | ((result: unknown) => Record<string, unknown>);
}

function auditFromLastCall(): AuditShape {
  const options = mockRunBusinessTransaction.mock.calls[mockRunBusinessTransaction.mock.calls.length - 1]?.[0] as {
    audit: AuditShape;
  };
  return options.audit;
}

const STORED_USER = {
  id: 'uid-42',
  firebaseUid: 'uid-42',
  email: 'victim@example.com',
  displayName: 'Victim',
  roleId: 'viewer-role',
  phone: '01000000000',
  contact: { email: 'alt@example.com', phone: '01111111111' },
  isActive: true,
};

describe('users audit entries carry no PII', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Satisfied gate: an active owner remains, so the offboarding floor is
    // inert and these PII assertions are unaffected by it.
    mockRequirePermission.mockResolvedValue({
      userId: 'actor-1', userEmail: 'actor@example.com', roleId: 'admin-role',
      permissions: ['users:read', 'users:write', 'users:delete'],
    });
    mockUserQuery.mockResolvedValue([
      { id: 'owner-1', firebaseUid: 'owner-1', email: 'o@x.test', displayName: 'O', roleId: 'owner', isActive: true, deletedAt: null },
    ]);
    mockRunBusinessTransaction.mockImplementation(
      async ({ operation }: { operation: (ctx: typeof mockCtx) => Promise<unknown> }) => operation(mockCtx),
    );
    mockCtx.get.mockResolvedValue({
      id: 'uid-42',
      exists: () => true,
      data: () => STORED_USER,
    });
    mockGetById.mockResolvedValue(STORED_USER);
  });

  it('masks email, phone and contact in the update before/after snapshots', async () => {
    const svc = new UsersService();

    await svc.updateWithAudit(
      'uid-42',
      { displayName: 'Renamed', phone: '01222222222' },
      'actor-1',
      'actor@example.com',
    );

    const audit = auditFromLastCall();
    expect(audit.action).toBe('update');
    expect(audit.resource).toBe('users');
    expect(audit.resourceId).toBe('uid-42');

    const metadata = audit.metadata({ before: STORED_USER, after: { displayName: 'Renamed', phone: '01222222222' } }) as {
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    };
    const serialized = JSON.stringify(metadata);

    expect(serialized).not.toContain('victim@example.com');
    expect(serialized).not.toContain('01000000000');
    expect(serialized).not.toContain('01111111111');
    expect(serialized).not.toContain('01222222222');
    expect(serialized).not.toContain('alt@example.com');
    expect(metadata.before.email).toBe('[redacted]');
    expect(metadata.after.phone).toBe('[redacted]');
    // The non-PII change is still fully legible in the audit trail.
    expect(metadata.after.displayName).toBe('Renamed');
  });

  it('masks PII in the create payload audit entry', async () => {
    const svc = new UsersService();

    await svc.createWithAudit(
      { email: 'new@example.com', displayName: 'New', roleId: 'viewer-role', phone: '010', isActive: true },
      'actor-1',
      'actor@example.com',
    );

    const metadata = auditFromLastCall().metadata as { data: Record<string, unknown> };
    expect(JSON.stringify(metadata)).not.toContain('new@example.com');
    expect(metadata.data.email).toBe('[redacted]');
    expect(metadata.data.roleId).toBe('viewer-role');
  });

  it('masks PII in the offboarding (soft-delete) audit entry', async () => {
    const svc = new UsersService();

    await svc.softDeleteWithAudit('uid-42', 'actor-1', 'actor@example.com');

    const metadata = auditFromLastCall().metadata(STORED_USER) as { deleted: Record<string, unknown> };
    expect(JSON.stringify(metadata)).not.toContain('victim@example.com');
    expect(metadata.deleted.email).toBe('[redacted]');
    expect(metadata.deleted.displayName).toBe('Victim');
  });
});
