/**
 * L5 — a business write must have a nameable actor.
 *
 * `create` / `createWithId` resolved the actor with `.catch(() => null)` and
 * stamped `createdBy: null`, so a session whose auth context could not be
 * resolved produced a record whose author can never be established. The write
 * now fails instead of committing an unfalsifiable document.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const resolveAuthContext = vi.hoisted(() => vi.fn());
const addDocMock = vi.hoisted(() => vi.fn());
const setDocMock = vi.hoisted(() => vi.fn());
const getDocMock = vi.hoisted(() => vi.fn());

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { resolveAuthContext: (...a: unknown[]) => resolveAuthContext(...a) },
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, name: string) => ({ id: name, col: name })),
  doc: vi.fn((_db: unknown, ...segments: string[]) => ({ id: segments[segments.length - 1] })),
  getDoc: (...a: unknown[]) => getDocMock(...a),
  getDocs: vi.fn(async () => ({ docs: [], size: 0 })),
  addDoc: (...a: unknown[]) => addDocMock(...a),
  updateDoc: vi.fn(async () => {}),
  deleteDoc: vi.fn(async () => {}),
  setDoc: (...a: unknown[]) => setDocMock(...a),
  query: vi.fn(() => ({ constraints: [] })),
  where: vi.fn(() => ({})),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  startAfter: vi.fn(() => ({})),
  getCountFromServer: vi.fn(),
  serverTimestamp: vi.fn(() => 'TS'),
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

const { BaseService } = await import('../BaseService');

class ProbeService extends BaseService<{ id: string; createdBy?: string | null; name?: string }> {
  constructor() { super('probe_entities'); }
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveAuthContext.mockResolvedValue({ userId: 'actor-1', userEmail: 'actor@example.com', roleId: 'admin', permissions: [] });
  getDocMock.mockResolvedValue({ exists: () => true, data: () => ({ name: 'x' }) });
  addDocMock.mockResolvedValue({ id: 'new-1' });
});

describe('BaseService.create actor resolution', () => {
  it('stamps the resolved actor', async () => {
    const svc = new ProbeService();

    await svc.create({ name: 'x' });

    expect(addDocMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ createdBy: 'actor-1' }),
    );
  });

  it('refuses the write when the actor cannot be resolved', async () => {
    resolveAuthContext.mockRejectedValue(new Error('User is not authenticated'));
    const svc = new ProbeService();

    await expect(svc.create({ name: 'x' })).rejects.toThrow(/no verifiable author/);
    expect(addDocMock).not.toHaveBeenCalled();
  });

  it('never writes a null createdBy', async () => {
    resolveAuthContext.mockRejectedValue(new Error('Role document missing'));
    const svc = new ProbeService();

    await expect(svc.create({ name: 'x' })).rejects.toThrow();
    const written = addDocMock.mock.calls;
    expect(written).toHaveLength(0);
  });
});

describe('BaseService.createWithId actor resolution', () => {
  it('stamps the resolved actor', async () => {
    const svc = new ProbeService();

    await svc.createWithId('fixed-1', { name: 'x' });

    expect(setDocMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ createdBy: 'actor-1' }),
    );
  });

  it('refuses the write when the actor cannot be resolved', async () => {
    resolveAuthContext.mockRejectedValue(new Error('User has no role assignment'));
    const svc = new ProbeService();

    await expect(svc.createWithId('fixed-1', { name: 'x' })).rejects.toThrow(/no verifiable author/);
    expect(setDocMock).not.toHaveBeenCalled();
  });
});
