/**
 * PHASE 5 - service-layer authorization for MasterDataService and DocumentService.
 *
 * The `firestore.rules` already guarded these writes, but the rules are the
 * DATABASE boundary, not the service boundary: any caller reaching these service
 * methods with a direct client (a future feature, a script, a component that
 * calls the service instead of the API) was relying entirely on the rules. Each
 * test below asserts the four properties the phase requires:
 *
 *   1. the correct permission is required,
 *   2. the check happens BEFORE any mutation or externally visible side effect,
 *   3. an authorized caller still succeeds, and
 *   4. a rejected call produces no mutation at all.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockStore = vi.hoisted(() => ({ data: {} as Record<string, Record<string, Record<string, unknown>>> }));

const requirePermission = vi.hoisted(() => vi.fn());
const requireAllPermissions = vi.hoisted(() => vi.fn());

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: (...a: unknown[]) => requirePermission(...a),
    requireAllPermissions: (...a: unknown[]) => requireAllPermissions(...a),
    resolveAuthContext: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
    clearCache: vi.fn(),
    invalidateCache: vi.fn(),
  },
}));

const fetchMock = vi.hoisted(() => vi.fn());
vi.stubGlobal('fetch', fetchMock);

// The API endpoints reject an unauthenticated caller, so the header builder has to
// produce a token. Its rejection path ("Not signed in (401)") is not what these
// tests are about - the permission gate is - so it is stubbed, not exercised.
vi.mock('../../lib/apiAuth', () => ({
  getAuthHeaders: vi.fn(async () => ({ Authorization: 'Bearer test-token' })),
}));

let autoId = 0;
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
  doc: vi.fn((first: unknown, second?: string, third?: string) => {
    if (second === undefined) {
      const ref = first as { collectionName?: string; id: string };
      return { col: ref.collectionName ?? ref.id, id: `auto-${++autoId}` };
    }
    if (third === undefined) return { col: second, id: `auto-${++autoId}` };
    return { col: second, id: third };
  }),
  getDoc: vi.fn(async (ref: { col: string; id: string }) => {
    const d = mockStore.data[ref.col]?.[ref.id];
    if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
    return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
  }),
  getDocs: vi.fn(async (q: { col?: string; collectionName?: string; constraints?: unknown[] }) => {
    const col = q.col ?? q.collectionName ?? '';
    return {
      docs: Object.entries(mockStore.data[col] ?? {}).map(([id, v]) => ({ id, data: () => ({ ...v }) })),
      size: Object.keys(mockStore.data[col] ?? {}).length,
      empty: Object.keys(mockStore.data[col] ?? {}).length === 0,
    };
  }),
  query: vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ...(ref as object), constraints })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  startAfter: vi.fn(() => ({})),
  serverTimestamp: vi.fn(() => 'NOW'),
  addDoc: vi.fn(async (ref: { col: string }) => ({ id: `auto-${++autoId}`, path: ref.col })),
  getCountFromServer: vi.fn(async () => ({ data: () => ({ count: 0 }) })),
  Timestamp: { now: vi.fn(() => new Date()), fromDate: vi.fn((d: Date) => ({ toDate: () => d })) },
}));

// Writes must land in the store, or "no mutation" could not be asserted.
vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) =>
    operation({
      get: async (ref: { col: string; id: string }) => {
        const d = mockStore.data[ref.col]?.[ref.id];
        return d
          ? { exists: () => true, id: ref.id, data: () => ({ ...d }) }
          : { exists: () => false, id: ref.id, data: () => undefined };
      },
      set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
        if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
        mockStore.data[ref.col]![ref.id] = { ...data };
      },
      update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
        if (mockStore.data[ref.col]?.[ref.id]) {
          mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
        }
      },
      delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      docRef: (path: string, id: string) => ({ col: path, id }),
      collectionRef: (path: string) => ({ id: path, col: path, collectionName: path }),
      addAuditEntry: vi.fn(),
      userId: 'u1',
      userEmail: 'u@test.com',
    })),
  runBusinessBatch: vi.fn(),
}));

const { categoriesService } = await import('../CategoriesService');
const { productsService } = await import('../ProductsService');
const { documentService } = await import('../DocumentService');

beforeEach(() => {
  vi.clearAllMocks();
  autoId = 0;
  mockStore.data = {};
  requirePermission.mockResolvedValue({ userId: 'admin-1', userEmail: 'admin@example.com' });
  fetchMock.mockReset();
});

// ═══════════════════════════════════════════════════════════════════════════
// MasterDataService (CategoriesService -> categories:write)
// ═══════════════════════════════════════════════════════════════════════════

describe('MasterDataService authorization', () => {
  const parent = () => {
    if (!mockStore.data['categories']) mockStore.data['categories'] = {};
    mockStore.data['categories']!['root'] = {
      id: 'root', name: 'Root', isGroup: true, allowPosting: false, level: 1,
      deletedAt: null, createdAt: 'x', createdBy: 'seed',
    };
    return 'root';
  };

  it('createWithAudit requires categories:write', async () => {
    parent();
    await categoriesService.createWithAudit({ name: 'Child', parentId: 'root', level: 2 }, 'u1', 'u@test.com');
    expect(requirePermission).toHaveBeenCalledWith('categories:write');
  });

  it('createWithAudit rejects an unauthorized caller and writes NOTHING', async () => {
    parent();
    requirePermission.mockRejectedValue(new Error('Missing permission: categories:write'));
    await expect(
      categoriesService.createWithAudit({ name: 'Child', parentId: 'root', level: 2 }, 'u1', 'u@test.com'),
    ).rejects.toThrow(/categories:write/);
    // The parent is the only document, i.e. no create happened.
    expect(Object.keys(mockStore.data['categories']!)).toEqual(['root']);
  });

  it('createWithAudit rejects an UNAUTHENTICATED caller and writes nothing', async () => {
    parent();
    requirePermission.mockRejectedValue(new Error('Not authenticated'));
    await expect(
      categoriesService.createWithAudit({ name: 'Child', parentId: 'root', level: 2 }, 'u1', 'u@test.com'),
    ).rejects.toThrow(/Not authenticated/);
    expect(Object.keys(mockStore.data['categories']!)).toEqual(['root']);
  });

  it('updateWithAudit requires categories:write and preserves authorized behaviour', async () => {
    parent();
    await categoriesService.updateWithAudit('root', { name: 'Renamed' }, 'u1', 'u@test.com');
    expect(requirePermission).toHaveBeenCalledWith('categories:write');
    expect(mockStore.data['categories']!['root']!.name).toBe('Renamed');
  });

  it('updateWithAudit rejects an unauthorized caller and does not mutate', async () => {
    parent();
    requirePermission.mockRejectedValue(new Error('Missing permission: categories:write'));
    await expect(categoriesService.updateWithAudit('root', { name: 'Hacked' }, 'u1', 'u@test.com'))
      .rejects.toThrow(/categories:write/);
    expect(mockStore.data['categories']!['root']!.name).toBe('Root');
  });

  // ═════════════════════════════════════════════════════════════════════════
  // CodedMasterDataService (ProductsService -> products:write)
  // ═════════════════════════════════════════════════════════════════════════

  const product = (over: Record<string, unknown> = {}) => ({
    code: 'P-100',
    name: 'Bolt',
    categoryId: 'root',
    unitPrice: 1,
    costPrice: 0.5,
    unit: 'pcs',
    ...over,
  });

  it('coded createWithAudit requires products:write, NOT a generic one', async () => {
    if (!mockStore.data['categories']) mockStore.data['categories'] = {};
    mockStore.data['categories']!['root'] = { id: 'root', name: 'Root', isGroup: true, deletedAt: null };
    await productsService.createWithAudit(product(), 'u1', 'u@test.com');
    expect(requirePermission).toHaveBeenCalledWith('products:write');
    expect(mockStore.data['products']!['P-100']).toBeTruthy();
  });

  it('coded createWithAudit rejects an unauthorized caller and writes nothing', async () => {
    if (!mockStore.data['categories']) mockStore.data['categories'] = {};
    mockStore.data['categories']!['root'] = { id: 'root', name: 'Root', isGroup: true, deletedAt: null };
    requirePermission.mockRejectedValue(new Error('Missing permission: products:write'));
    await expect(productsService.createWithAudit(product(), 'u1', 'u@test.com'))
      .rejects.toThrow(/products:write/);
    // Not even the deterministic doc id was created.
    expect(mockStore.data['products']).toBeUndefined();
  });

  it('coded updateWithAudit rejects an unauthorized caller and does not mutate', async () => {
    if (!mockStore.data['products']) mockStore.data['products'] = {};
    mockStore.data['products']!['P-100'] = { ...product(), deletedAt: null };
    requirePermission.mockRejectedValue(new Error('Missing permission: products:write'));
    await expect(productsService.updateWithAudit('P-100', { name: 'Hacked' }, 'u1', 'u@test.com'))
      .rejects.toThrow(/products:write/);
    expect(mockStore.data['products']!['P-100']!.name).toBe('Bolt');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// DocumentService
// ═══════════════════════════════════════════════════════════════════════════

describe('DocumentService authorization', () => {
  const file = () => new File(['hello'], 'note.txt', { type: 'text/plain' });

  const seedDoc = () => {
    if (!mockStore.data['documents']) mockStore.data['documents'] = {};
    mockStore.data['documents']!['d1'] = {
      id: 'd1', name: 'note.txt', type: 'text/plain', repositoryPath: 'p/note.txt',
      mimeType: 'text/plain', size: 5, module: 'general', referenceType: 'test',
      referenceId: 'r1', uploadedBy: 'u1', retentionClass: 'permanent',
      deletedAt: null, createdAt: 'x', createdBy: 'seed',
    };
  };

  const okResponse = (body: unknown) =>
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => body });

  // ── upload ────────────────────────────────────────────────────────────────

  it('upload requires documents:write BEFORE the bytes leave the process', async () => {
    requirePermission.mockRejectedValue(new Error('Missing permission: documents:write'));
    await expect(documentService.upload(file(), 'general', 'test', 'r1', 'u1', 'u@test.com'))
      .rejects.toThrow(/documents:write/);
    // The decisive assertion: no network call at all. A check placed after the
    // upload would already have pushed the file to the document store.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('upload rejects an UNAUTHENTICATED caller and makes no request', async () => {
    requirePermission.mockRejectedValue(new Error('Not authenticated'));
    await expect(documentService.upload(file(), 'general', 'test', 'r1', 'u1', 'u@test.com'))
      .rejects.toThrow(/Not authenticated/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockStore.data['documents']).toBeUndefined();
  });

  it('upload still succeeds for an authorized caller', async () => {
    okResponse({ repositoryPath: 'p/note.txt' });
    const created = await documentService.upload(file(), 'general', 'test', 'r1', 'u1', 'u@test.com');
    expect(requirePermission).toHaveBeenCalledWith('documents:write');
    expect(created.repositoryPath).toBe('p/note.txt');
    expect(Object.values(mockStore.data['documents'] ?? {})).toHaveLength(1);
  });

  // ── deleteDocument ────────────────────────────────────────────────────────

  it('deleteDocument requires documents:write and makes no request without it', async () => {
    seedDoc();
    requirePermission.mockRejectedValue(new Error('Missing permission: documents:write'));
    await expect(documentService.deleteDocument('d1', 'u1', 'u@test.com')).rejects.toThrow(/documents:write/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockStore.data['documents']!['d1']).toBeTruthy();
  });

  it('deleteDocument succeeds for an authorized caller', async () => {
    seedDoc();
    okResponse({ ok: true });
    await documentService.deleteDocument('d1', 'u1', 'u@test.com');
    expect(requirePermission).toHaveBeenCalledWith('documents:write');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // ── getDownloadUrl ────────────────────────────────────────────────────────

  it('getDownloadUrl requires documents:read and mints no URL without it', async () => {
    seedDoc();
    requirePermission.mockRejectedValue(new Error('Missing permission: documents:read'));
    await expect(documentService.getDownloadUrl('d1', 'u1', 'u@test.com')).rejects.toThrow(/documents:read/);
    // A signed URL is the privilege here: nothing must be requested without it.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('getDownloadUrl requires documents:read specifically, not documents:write', async () => {
    seedDoc();
    await documentService.getDownloadUrl('d1', 'u1', 'u@test.com').catch(() => undefined);
    const perms = requirePermission.mock.calls.map((c) => c[0]);
    expect(perms).toContain('documents:read');
    expect(perms).not.toContain('documents:write');
  });

  it('getDownloadUrl succeeds for a documents:read holder', async () => {
    seedDoc();
    okResponse({ url: 'https://signed.example/abc' });
    const result = await documentService.getDownloadUrl('d1', 'u1', 'u@test.com');
    expect(result.url).toBe('https://signed.example/abc');
  });

  // ── the mutations that already had a check stay protected ────────────────

  it('setRetention, sign and approve keep requiring documents:write', async () => {
    seedDoc();
    for (const call of [
      () => documentService.setRetention('d1', { retentionClass: 'permanent' }, 'u1', 'u@test.com'),
      () => documentService.sign('d1', 'u1', 'u@test.com'),
      () => documentService.approve('d1', 'u1', 'u@test.com'),
    ]) {
      requirePermission.mockClear();
      requirePermission.mockRejectedValue(new Error('Missing permission: documents:write'));
      await expect(call()).rejects.toThrow(/documents:write/);
      expect(requirePermission).toHaveBeenCalledWith('documents:write');
    }
    expect(mockStore.data['documents']!['d1']).toBeTruthy();
  });
});
