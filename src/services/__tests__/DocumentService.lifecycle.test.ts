import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import type { DocumentRecord } from '../../types/firebase/documents';

const state = vi.hoisted(() => ({
  getById: vi.fn(),
  updateWithAudit: vi.fn(),
  softDeleteWithAudit: vi.fn(),
  createWithAudit: vi.fn(),
  audit: vi.fn(),
  fetch: vi.fn(),
  requirePermission: vi.fn(),
  resolveAuthContext: vi.fn(),
}));

vi.mock('../BaseEntityService', () => ({
  BaseEntityService: class {
    collectionName: string;
    constructor(collectionName: string) {
      this.collectionName = collectionName;
    }
    getById = (...args: unknown[]) => state.getById(...args);
    updateWithAudit = (...args: unknown[]) => state.updateWithAudit(...args);
    softDeleteWithAudit = (...args: unknown[]) => state.softDeleteWithAudit(...args);
    createWithAudit = (...args: unknown[]) => state.createWithAudit(...args);
    audit = (...args: unknown[]) => state.audit(...args);
    query = vi.fn();
  },
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: (...args: unknown[]) => state.requirePermission(...args),
    resolveAuthContext: (...args: unknown[]) => state.resolveAuthContext(...args),
  },
}));

vi.mock('../../lib/apiAuth', () => ({
  getAuthHeaders: async () => ({ 'Content-Type': 'application/json', Authorization: 'Bearer test-token' }),
}));

const { documentService, validateDocumentLifecycle, DEFAULT_DOCUMENT_RETENTION_CLASS } = await import(
  '../DocumentService'
);

function makeRecord(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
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
    version: 1,
    retentionClass: 'operational',
    ...overrides,
  } as DocumentRecord;
}

function okResponse(body: unknown = { success: true }): unknown {
  return { ok: true, status: 200, json: async () => body, text: async () => '' };
}

function fakeFile(name = 'report.pdf', type = 'application/pdf'): File {
  return new File(['%PDF-1.4 test'], name, { type });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.getById.mockResolvedValue(makeRecord());
  state.updateWithAudit.mockResolvedValue(undefined);
  state.softDeleteWithAudit.mockResolvedValue(undefined);
  state.createWithAudit.mockImplementation(async (_data: unknown) => makeRecord());
  state.audit.mockResolvedValue(undefined);
  state.requirePermission.mockResolvedValue({ userId: 'user-1' });
  state.resolveAuthContext.mockResolvedValue({ userId: 'user-1', userEmail: 'user@example.com' });
  state.fetch.mockResolvedValue(okResponse({ repositoryPath: 'quality/general/insp-1/1-report.pdf' }));
  vi.stubGlobal('fetch', (...args: unknown[]) => state.fetch(...args));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DocumentService lifecycle validation', () => {
  it('defaults an upload to the first revision and an operational retention class', () => {
    expect(validateDocumentLifecycle({})).toEqual({
      retentionClass: DEFAULT_DOCUMENT_RETENTION_CLASS,
      version: 1,
    });
  });

  it('accepts a time-bound retention class with an expiry', () => {
    const expiresAt = Timestamp.fromDate(new Date('2027-01-01T00:00:00Z'));
    expect(validateDocumentLifecycle({ retentionClass: 'statutory', version: 3, expiresAt })).toEqual({
      retentionClass: 'statutory',
      version: 3,
      expiresAt,
    });
  });

  it('refuses an unknown retention class', () => {
    expect(() => validateDocumentLifecycle({ retentionClass: 'forever-ish' }))
      .toThrow(/فئة الاحتفاظ غير معروفة/);
  });

  it('refuses a version below 1', () => {
    expect(() => validateDocumentLifecycle({ version: 0 })).toThrow(/رقم النسخة/);
  });

  it('refuses an expiry on a permanent document', () => {
    expect(() =>
      validateDocumentLifecycle({
        retentionClass: 'permanent',
        expiresAt: Timestamp.fromDate(new Date('2030-01-01T00:00:00Z')),
      }),
    ).toThrow(/النسخة الدائمة لا تقبل تاريخ انتهاء/);
  });
});

describe('DocumentService.upload', () => {
  it('stamps the governed lifecycle onto the created record', async () => {
    await documentService.upload(fakeFile(), 'quality', 'general', 'insp-1', 'user-1', 'user@example.com');

    const [data] = state.createWithAudit.mock.calls[0] as [Record<string, unknown>];
    expect(data).toMatchObject({
      name: 'report.pdf',
      module: 'quality',
      referenceType: 'general',
      referenceId: 'insp-1',
      version: 1,
      retentionClass: 'operational',
    });
    expect(data.expiresAt).toBeUndefined();
  });

  it('accepts an explicit retention class and expiry', async () => {
    const expiresAt = Timestamp.fromDate(new Date('2028-03-03T00:00:00Z'));
    await documentService.upload(fakeFile(), 'quality', 'general', 'insp-1', 'user-1', 'user@example.com', {
      retentionClass: 'statutory',
      expiresAt,
    });

    const [data] = state.createWithAudit.mock.calls[0] as [Record<string, unknown>];
    expect(data).toMatchObject({ retentionClass: 'statutory', expiresAt });
  });

  it('never writes the record when the lifecycle is invalid', async () => {
    await expect(
      documentService.upload(fakeFile(), 'quality', 'general', 'insp-1', 'user-1', 'user@example.com', {
        retentionClass: 'nonsense' as never,
      }),
    ).rejects.toThrow(/دورة حياة المستند غير صالحة/);

    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.createWithAudit).not.toHaveBeenCalled();
  });

  it('surfaces the store refusal without writing a record', async () => {
    state.fetch.mockResolvedValue({ ok: false, status: 502, json: async () => ({ error: 'File upload failed' }) });

    await expect(
      documentService.upload(fakeFile(), 'quality', 'general', 'insp-1', 'user-1', 'user@example.com'),
    ).rejects.toThrow('File upload failed');
    expect(state.createWithAudit).not.toHaveBeenCalled();
  });
});

describe('DocumentService retention, signature and approval', () => {
  it('requires documents:write to change the retention class', async () => {
    await documentService.setRetention('doc-1', { retentionClass: 'statutory' }, 'user-1', 'user@example.com');

    expect(state.requirePermission).toHaveBeenCalledWith('documents:write');
    expect(state.updateWithAudit).toHaveBeenCalledWith(
      'doc-1',
      { retentionClass: 'statutory', updatedBy: 'user-1' },
      'user-1',
      'user@example.com',
    );
  });

  it('refuses to re-classify a document that was already approved for release', async () => {
    state.getById.mockResolvedValue(makeRecord({ approvedBy: 'user-2' }));

    await expect(
      documentService.setRetention('doc-1', { retentionClass: 'transient' }, 'user-1', 'user@example.com'),
    ).rejects.toThrow(/approved for release/);
    expect(state.updateWithAudit).not.toHaveBeenCalled();
  });

  it('records the signer and the instant of signing', async () => {
    await documentService.sign('doc-1', 'user-1', 'user@example.com');

    const [, data] = state.updateWithAudit.mock.calls[0] as [string, Record<string, unknown>];
    expect(data.signedBy).toBe('user-1');
    expect(data.signedAt).toBeInstanceOf(Timestamp);
  });

  it('refuses to re-sign a document signed by somebody else', async () => {
    state.getById.mockResolvedValue(makeRecord({ signedBy: 'user-2', signedAt: Timestamp.now() }));

    await expect(documentService.sign('doc-1', 'user-1', 'user@example.com')).rejects.toThrow(
      /already signed by user-2/,
    );
    expect(state.updateWithAudit).not.toHaveBeenCalled();
  });

  it('refuses to approve a document that was never signed', async () => {
    await expect(documentService.approve('doc-1', 'user-1', 'user@example.com')).rejects.toThrow(
      /must be signed before/,
    );
    expect(state.updateWithAudit).not.toHaveBeenCalled();
  });

  it('records the approver once the document is signed', async () => {
    state.getById.mockResolvedValue(makeRecord({ signedBy: 'user-1', signedAt: Timestamp.now() }));

    await documentService.approve('doc-1', 'user-2', 'user@example.com');

    const [, data] = state.updateWithAudit.mock.calls[0] as [string, Record<string, unknown>];
    expect(data.approvedBy).toBe('user-2');
    expect(data.approvedAt).toBeInstanceOf(Timestamp);
  });

  it('treats an expired, non-permanent document as expired', () => {
    const past = Timestamp.fromDate(new Date('2020-01-01T00:00:00Z'));
    expect(documentService.isExpired(makeRecord({ expiresAt: past }))).toBe(true);
    expect(
      documentService.isExpired(makeRecord({ retentionClass: 'permanent', expiresAt: past })),
    ).toBe(false);
    expect(documentService.isExpired(makeRecord())).toBe(false);
  });
});

describe('DocumentService.getDownloadUrl', () => {
  it('audits the download with the caller uid and returns the payload', async () => {
    state.fetch.mockResolvedValue(
      okResponse({ content: 'YmFzZTY0', mimeType: 'application/pdf', fileName: 'report.pdf' }),
    );

    const result = await documentService.getDownloadUrl('doc-1', 'user-1', 'user@example.com');

    expect(result).toEqual({ content: 'YmFzZTY0', mimeType: 'application/pdf', fileName: 'report.pdf' });
    expect(state.audit).toHaveBeenCalledWith('download', 'doc-1', 'user-1', 'user@example.com', {
      fileName: 'report.pdf',
      repositoryPath: 'quality/general/insp-1/1700000000000-report.pdf',
    });
  });

  it('resolves the live session when no uid was passed, because an empty uid is dropped by the audit rule', async () => {
    state.fetch.mockResolvedValue(
      okResponse({ content: 'YmFzZTY0', mimeType: 'application/pdf', fileName: 'report.pdf' }),
    );

    await documentService.getDownloadUrl('doc-1', '', '');

    expect(state.resolveAuthContext).toHaveBeenCalled();
    expect(state.audit).toHaveBeenCalledWith(
      'download',
      'doc-1',
      'user-1',
      'user@example.com',
      expect.any(Object),
    );
  });

  it('fails loudly, and logs locally, when no audit actor can be resolved at all', async () => {
    state.resolveAuthContext.mockRejectedValue(new Error('User is not authenticated'));
    state.fetch.mockResolvedValue(
      okResponse({ content: 'YmFzZTY0', mimeType: 'application/pdf', fileName: 'report.pdf' }),
    );
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(documentService.getDownloadUrl('doc-1', '  ', '')).rejects.toThrow(/unattributed/);

    expect(errorSpy).toHaveBeenCalled();
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.audit).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('does not return an unrecorded download when the audit write is refused', async () => {
    state.audit.mockRejectedValue(new Error('PERMISSION_DENIED'));

    await expect(documentService.getDownloadUrl('doc-1', 'user-1', 'user@example.com')).rejects.toThrow(
      /PERMISSION_DENIED/,
    );
  });

  it('never fetches a document that does not exist', async () => {
    state.getById.mockResolvedValue(null);

    await expect(documentService.getDownloadUrl('ghost', 'user-1', 'user@example.com')).rejects.toThrow(
      'Document not found',
    );
    expect(state.fetch).not.toHaveBeenCalled();
  });
});
