import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { DocumentRecord } from '../../types/firebase/documents';

const state = vi.hoisted(() => ({
  getById: vi.fn(),
  softDeleteWithAudit: vi.fn(),
  createWithAudit: vi.fn(),
  audit: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('../BaseEntityService', () => ({
  BaseEntityService: class {
    collectionName: string;
    constructor(collectionName: string) {
      this.collectionName = collectionName;
    }
    getById = (...args: unknown[]) => state.getById(...args);
    softDeleteWithAudit = (...args: unknown[]) => state.softDeleteWithAudit(...args);
    createWithAudit = (...args: unknown[]) => state.createWithAudit(...args);
    audit = (...args: unknown[]) => state.audit(...args);
    query = vi.fn();
  },
}));

// `../AuthorizationService` imports `src/lib/firebase.ts`, which calls
// `initializeApp()` + `initializeFirestore()` at IMPORT time. Stub it so loading
// the graph under test cannot construct a live Firestore client.
// See audit/static/firebase-reachability.mjs.
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../../lib/apiAuth', () => ({
  getAuthHeaders: async () => ({ 'Content-Type': 'application/json', Authorization: 'Bearer test-token' }),
}));

// PHASE 5: `deleteDocument` now requires `documents:write` in the SERVICE, before
// any request. The tests below are about the blob/record failure modes, so the
// caller is granted the permission; the gate itself is covered by
// ServiceAuthorization.phase5.test.ts.
vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue({ userId: 'u1', userEmail: 'u1@test.com' }),
    requireAllPermissions: vi.fn().mockResolvedValue({ userId: 'u1', userEmail: 'u1@test.com' }),
    resolveAuthContext: vi.fn().mockResolvedValue({ userId: 'u1', userEmail: 'u1@test.com' }),
  },
}));

const { documentService } = await import('../DocumentService');

const record = {
  id: 'doc-1',
  name: 'report.pdf',
  type: 'application/pdf',
  url: '',
  repositoryPath: 'quality/general/insp-1/1700000000000-report.pdf',
  mimeType: 'application/pdf',
  size: 10,
  module: 'quality',
  referenceType: 'general',
  referenceId: 'insp-1',
  uploadedBy: 'user-1',
} as unknown as DocumentRecord;

function okResponse(): unknown {
  return { ok: true, status: 200, json: async () => ({ success: true }), text: async () => '' };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.getById.mockResolvedValue(record);
  state.softDeleteWithAudit.mockResolvedValue(undefined);
  state.audit.mockResolvedValue(undefined);
  state.fetch.mockResolvedValue(okResponse());
  vi.stubGlobal('fetch', (...args: unknown[]) => state.fetch(...args));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DocumentService.deleteDocument', () => {
  it('removes the blob and then soft-deletes the record', async () => {
    await expect(documentService.deleteDocument('doc-1', 'user-1', 'user@example.com')).resolves.toBeUndefined();

    expect(state.fetch).toHaveBeenCalledWith('/api/documents/delete', expect.objectContaining({ method: 'POST' }));
    expect(state.softDeleteWithAudit).toHaveBeenCalledWith('doc-1', 'user-1', 'user@example.com');
    expect(state.audit).not.toHaveBeenCalled();
  });

  it('refuses to delete a record that does not exist', async () => {
    state.getById.mockResolvedValue(null);

    await expect(documentService.deleteDocument('ghost', 'user-1', 'user@example.com')).rejects.toThrow('Document not found');
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.softDeleteWithAudit).not.toHaveBeenCalled();
  });

  it('does not touch the record when the store refuses the delete', async () => {
    state.fetch.mockResolvedValue({ ok: false, status: 403, json: async () => ({ error: 'Forbidden' }) });

    await expect(documentService.deleteDocument('doc-1', 'user-1', 'user@example.com')).rejects.toThrow('Forbidden');
    expect(state.softDeleteWithAudit).not.toHaveBeenCalled();
  });

  it('fails loudly when the blob is gone but the record survives', async () => {
    state.softDeleteWithAudit.mockRejectedValue(new Error('Firestore unavailable'));

    await expect(documentService.deleteDocument('doc-1', 'user-1', 'user@example.com'))
      .rejects.toThrow(/orphaned/);
    expect(state.softDeleteWithAudit).toHaveBeenCalledTimes(1);
  });

  it('keeps the underlying failure as the cause so it can be reported', async () => {
    const cause = new Error('Firestore unavailable');
    state.softDeleteWithAudit.mockRejectedValue(cause);

    await expect(documentService.deleteDocument('doc-1', 'user-1', 'user@example.com'))
      .rejects.toMatchObject({ cause });
  });

  it('records the incomplete delete in the audit trail', async () => {
    state.softDeleteWithAudit.mockRejectedValue(new Error('Firestore unavailable'));

    await expect(documentService.deleteDocument('doc-1', 'user-1', 'user@example.com')).rejects.toThrow();

    expect(state.audit).toHaveBeenCalledWith(
      'delete-incomplete',
      'doc-1',
      'user-1',
      'user@example.com',
      {
        repositoryPath: 'quality/general/insp-1/1700000000000-report.pdf',
        fileDeleted: true,
        metadataDeleted: false,
        error: 'Firestore unavailable',
      },
    );
  });

  it('still surfaces the failure when the audit write itself cannot land', async () => {
    state.softDeleteWithAudit.mockRejectedValue(new Error('Firestore unavailable'));
    state.audit.mockRejectedValue(new Error('audit write refused'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(documentService.deleteDocument('doc-1', 'user-1', 'user@example.com'))
      .rejects.toThrow(/orphaned/);

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
