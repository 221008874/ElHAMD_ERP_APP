import { vi, describe, it, expect, beforeEach } from 'vitest';

/**
 * Read-before-write is a TRANSACTION-WIDE rule, not a per-document one.
 *
 * The real client SDK (`@firebase/firestore` 4.16.0 via `firebase` 12.15.0)
 * aborts any transaction with
 *   `failed-precondition: Firestore transactions require all reads to be
 *    executed before all writes`
 * the moment a `transaction.get()` is issued after any `transaction.set()` /
 * `update()` / `delete()` — even when the read and the earlier write touch
 * DIFFERENT documents.
 *
 * This is what broke role creation in the running app. `BaseEntityService`
 * used to write the entity and THEN call `writeCompanionDocuments`, and
 * `RolesService`'s companion read its `role_permission_index` projection to
 * preserve `createdAt`. That read satisfied get-then-set for its own document
 * yet still aborted the whole transaction, so "إنشاء دور" failed with
 * `تعذّر إتمام العملية: Firestore transactions require all reads to be executed
 * before all writes`.
 *
 * The mock below therefore ENFORCES the rule instead of only recording calls —
 * a harness that merely recorded them let the bug ship, and so did the mock in
 * the sibling `*.test.ts` suites.
 */

const mockGetById = vi.fn();
const mockRunBusinessTransaction = vi.hoisted(() => vi.fn());
const mockCtx = vi.hoisted(() => ({
  userId: 'u1',
  userEmail: 'u1@example.com',
  get: vi.fn(),
  set: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  /** Ordered event log: { kind: 'read' | 'write', col: string }. */
  log: [] as Array<{ kind: 'read' | 'write'; col: string }>,
  /** Flipped by `enableReadBeforeWriteEnforcement`. */
  enforce: false,
  docRef: vi.fn((path: string, id: string) => ({ id, col: path })),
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
  permissions?: string[];
  isActive?: boolean;
}

/**
 * Mirrors `RolesService`: the companion READS an existing projection (to
 * preserve its `createdAt`) and then writes it back.
 */
class CompanionReadingDocs extends BaseEntityService<TestDoc> {
  constructor() {
    super('test_docs');
  }

  protected override async writeCompanionDocuments(
    ctx: { get: typeof mockCtx.get; set: typeof mockCtx.set },
    change: { mode: 'create' | 'update'; id: string },
  ): Promise<void> {
    const ref = ctx.docRef('projection', change.id);
    const existing = await ctx.get(ref);
    ctx.set(ref, {
      sourceId: change.id,
      mode: change.mode,
      preservedCreatedAt: existing.exists() ? existing.data()?.createdAt : null,
    });
  }
}

function enableReadBeforeWriteEnforcement(): void {
  mockCtx.enforce = true;
  mockCtx.log.length = 0;

  mockCtx.get.mockImplementation((ref: { col: string }) => {
    if (mockCtx.log.some((event) => event.kind === 'write')) {
      throw new Error(
        'Firestore transactions require all reads to be executed before all writes.',
      );
    }
    mockCtx.log.push({ kind: 'read', col: ref.col });
    return Promise.resolve({
      id: ref.id,
      exists: () => true,
      data: () => ({ createdAt: 'original-created-at' }),
    });
  });
  mockCtx.set.mockImplementation((ref: { col: string }) => {
    mockCtx.log.push({ kind: 'write', col: ref.col });
  });
  mockCtx.update.mockImplementation((ref: { col: string }) => {
    mockCtx.log.push({ kind: 'write', col: ref.col });
  });
}

describe('BaseEntityService companion-write ordering', () => {
  let svc: CompanionReadingDocs;

  beforeEach(() => {
    vi.clearAllMocks();
    mockCtx.log.length = 0;
    mockCtx.enforce = false;
    mockCtx.get.mockResolvedValue({
      id: 'd1',
      exists: () => true,
      data: () => ({ createdAt: 'original-created-at' }),
    });
    mockCtx.set.mockImplementation(() => undefined);
    mockCtx.update.mockImplementation(() => undefined);
    mockRunBusinessTransaction.mockImplementation(
      async ({ operation }: { operation: (ctx: typeof mockCtx) => Promise<unknown> }) => {
        // Each retry/attempt starts a fresh read phase, exactly as a new
        // transaction would.
        mockCtx.enforce = false;
        mockCtx.log.length = 0;
        return operation(mockCtx);
      },
    );
    mockGetById.mockResolvedValue({ id: 'auto-1', name: 'Item' });
    svc = new CompanionReadingDocs();
  });

  it('createWithAudit reads the companion before writing the entity', async () => {
    enableReadBeforeWriteEnforcement();

    await svc.createWithAudit({ permissions: ['a:read'] }, 'u1', 'u1@example.com');

    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.log).toEqual([
      { kind: 'read', col: 'projection' },
      { kind: 'write', col: 'projection' },
      { kind: 'write', col: 'test_docs' },
    ]);
  });

  it('updateWithAudit reads the companion before writing the entity', async () => {
    enableReadBeforeWriteEnforcement();

    await svc.updateWithAudit('d1', { permissions: ['a:write'] }, 'u1', 'u1@example.com');

    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.log).toEqual([
      { kind: 'read', col: 'test_docs' },
      { kind: 'read', col: 'projection' },
      { kind: 'write', col: 'projection' },
      { kind: 'write', col: 'test_docs' },
    ]);
  });

  it('still writes the companion payload and preserves its createdAt', async () => {
    await svc.createWithAudit({ permissions: ['a:read'] }, 'u1', 'u1@example.com');

    expect(mockCtx.get).toHaveBeenCalledWith({ id: 'auto-1', col: 'projection' });
    expect(mockCtx.set).toHaveBeenCalledWith(
      { id: 'auto-1', col: 'projection' },
      {
        sourceId: 'auto-1',
        mode: 'create',
        preservedCreatedAt: 'original-created-at',
      },
    );
    expect(mockCtx.set).toHaveBeenCalledWith(
      { id: 'auto-1', col: 'test_docs' },
      {
        permissions: ['a:read'],
        deletedAt: null,
        createdAt: { __sentinel: 'serverTimestamp' },
        updatedAt: { __sentinel: 'serverTimestamp' },
        createdBy: 'u1',
      },
    );
  });

  it('passes the pre-write snapshot to the companion on update', async () => {
    await svc.updateWithAudit('d1', { permissions: ['a:write'] }, 'u1', 'u1@example.com');

    expect(mockCtx.update).toHaveBeenCalledWith(
      { id: 'd1', col: 'test_docs' },
      {
        permissions: ['a:write'],
        updatedBy: 'u1',
        updatedAt: { __sentinel: 'serverTimestamp' },
      },
    );
    expect(mockCtx.set).toHaveBeenCalledWith(
      { id: 'd1', col: 'projection' },
      {
        sourceId: 'd1',
        mode: 'update',
        preservedCreatedAt: 'original-created-at',
      },
    );
  });
});
